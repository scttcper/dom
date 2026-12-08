#!/usr/bin/env node
// React Aria downstream suite: run the unmodified upstream adobe/react-spectrum Jest suite for
// `react-aria` and `react-aria-components` on
//   jsdom     upstream baseline (jest-environment-jsdom, upstream's config unchanged)
//   ctrl-dom   `testEnvironment: "@ctrl/dom-jest-environment"` (stock Testing Library from upstream's lockfile)
//   ctrl-dom-full  `preset: "@ctrl/dom"`: the environment plus @testing-library/{react,dom,user-event,jest-dom}
//             mapped to @ctrl/dom's CommonJS bundles
// Both install `pnpm build`'s release/ctrl-dom and release/dom-jest-environment into the checkout
// (../release.ts) and load them from there, as a user gets them from npm: never our TypeScript
// sources or per-package dist directories.
//
//   node downstream/react-aria/run.ts [--install] [--latest] [--preset smoke|interactions|all]
//        [--files a,b] [--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--no-build] [--no-report]
//
// Template: downstream/base-ui/run.ts (Vitest); upstream know-how from the author's earlier Jest
// runner (~/gh/vibedom/downstream/react-aria). Pinned commit (manifest.json), unmodified upstream
// tests (refuses tracked local changes), upstream's frozen yarn.lock + exact Yarn, fresh reports,
// every ctrl-dom mode compared with the jsdom baseline. See README.md.

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { buildRelease, describeRelease, installRelease } from "../release.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8")) as {
  repository: string;
  branch: string;
  commit: string;
  workspaces: string[];
  presets: Record<string, string[]>;
};

const MODES = ["jsdom", "ctrl-dom", "ctrl-dom-full"] as const;
type Mode = (typeof MODES)[number];
const SHIM_PACKAGES = ["react", "dom", "user-event", "jest-dom"] as const;

const { values } = parseArgs({
  options: {
    checkout: { type: "string", default: join(here, "checkout") },
    preset: { type: "string", default: "smoke" },
    files: { type: "string" },
    modes: { type: "string", default: MODES.join(",") },
    // Same explicit worker count for every mode (shared machine: keep timings comparable).
    workers: { type: "string", default: String(Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2)))) },
    triage: { type: "string" },
    latest: { type: "boolean", default: false },
    install: { type: "boolean", default: false },
    build: { type: "boolean", default: true },
    report: { type: "boolean", default: true },
    shims: { type: "string", default: SHIM_PACKAGES.join(",") },
    grep: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  allowNegative: true,
});

if (values.help) {
  console.log(
    "node downstream/react-aria/run.ts [--install] [--latest] [--preset smoke|interactions|all | --files a,b] " +
      "[--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--checkout PATH] [--no-build] [--no-report] [--triage all|fake-raf,no-pointer-event,isolate] [--shims react,dom,user-event,jest-dom] [--grep TEST_NAME_PATTERN]",
  );
  process.exit(0);
}

const checkout = resolve(values.checkout!);
const preset = values.files === undefined ? values.preset! : "custom";
const presets: Record<string, string[]> = { ...manifest.presets };
if (values.files !== undefined)
  presets.custom = values.files
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
const filters = presets[preset];
if (filters === undefined)
  throw new Error(`Unknown preset ${preset}; use ${Object.keys(manifest.presets).join(", ")} or --files.`);
const modes = values.modes!.split(",").map((m) => m.trim()) as Mode[];
for (const mode of modes) if (!MODES.includes(mode)) throw new Error(`Unknown mode ${mode}; use ${MODES.join(", ")}`);
const workers = Number(values.workers);
if (!Number.isSafeInteger(workers) || workers < 1) throw new Error("--workers must be a positive integer");
// --triage [all|fake-raf,no-pointer-event,isolate]: apply jest-environment.mjs's triage shims (see there).
// `isolate` is runner-level: workerIdleMemoryLimit: 1 makes Jest recycle the worker after every
// test file, so no file sees interface prototypes another file patched (one @ctrl/dom per worker).
const TRIAGE_SHIMS = ["fake-raf", "no-pointer-event", "isolate"];
const triageShims =
  values.triage === undefined
    ? null
    : values.triage === "" || values.triage === "all"
      ? TRIAGE_SHIMS
      : values.triage.split(",");
for (const t of triageShims ?? []) if (!TRIAGE_SHIMS.includes(t)) throw new Error(`Unknown triage shim ${t}`);
/** The shims jest-environment.mjs applies: with any, the ctrl-dom modes use that subclass as testEnvironment. */
const envTriage = triageShims?.some((t) => t !== "isolate") ?? false;
const shimSet = new Set(
  values
    .shims!.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
for (const s of shimSet) if (!(SHIM_PACKAGES as readonly string[]).includes(s)) throw new Error(`Unknown shim ${s}`);
const allShims = SHIM_PACKAGES.every((s) => shimSet.has(s));

// ---------------------------------------------------------------------------------------------
// Process helpers

interface CommandResult {
  code: number | null;
  signal: NodeJS.Signals | null;
}

function run(
  executable: string,
  argv: string[],
  cwd: string,
  log?: string,
  env: Record<string, string | undefined> = {},
): Promise<CommandResult> {
  return new Promise((resolveResult, reject) => {
    const out = log ? createWriteStream(log) : null;
    const child = spawn(executable, argv, {
      cwd,
      env: { ...process.env, ...env },
      stdio: out ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    if (out) {
      for (const stream of [child.stdout!, child.stderr!]) {
        stream.on("data", (chunk: Buffer) => {
          out.write(chunk);
          process.stdout.write(chunk);
        });
      }
    }
    child.once("error", (error) => {
      out?.end();
      reject(error);
    });
    child.once("close", (code, signal) => {
      if (out) out.end(() => resolveResult({ code, signal }));
      else resolveResult({ code, signal });
    });
  });
}

async function checked(
  executable: string,
  argv: string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
): Promise<void> {
  const result = await run(executable, argv, cwd, undefined, env);
  if (result.code !== 0) throw new Error(`${executable} ${argv.join(" ")} exited ${result.code ?? result.signal}`);
}

function git(argv: string[]): string {
  const result = spawnSync("git", argv, { cwd: checkout, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `git ${argv.join(" ")} failed`);
  return result.stdout.trim();
}

// ---------------------------------------------------------------------------------------------
// 1. Mirror upstream at the pinned commit (or upstream main with --latest)

const fetchRef = values.latest ? `refs/heads/${manifest.branch}` : manifest.commit;
if (!existsSync(join(checkout, ".git"))) {
  mkdirSync(dirname(checkout), { recursive: true });
  await checked("git", ["clone", "--no-checkout", "--depth", "1", manifest.repository, checkout], dirname(checkout));
  await checked("git", ["fetch", "--depth", "1", manifest.repository, fetchRef], checkout);
  await checked("git", ["checkout", "--detach", "FETCH_HEAD"], checkout);
} else {
  if (git(["status", "--porcelain", "--untracked-files=no"])) {
    throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
  }
  if (values.latest || git(["rev-parse", "HEAD"]) !== manifest.commit) {
    // Detached checkout of the fetched commit; branches/untracked files are left alone, no reset/clean.
    await checked("git", ["fetch", "--depth", "1", manifest.repository, fetchRef], checkout);
    await checked("git", ["checkout", "--detach", "FETCH_HEAD"], checkout);
  }
}
const commit = git(["rev-parse", "HEAD"]);
const commitInfo = git(["show", "-s", "--format=%cI%n%s", "HEAD"]).split("\n");
if (!values.latest && commit !== manifest.commit)
  throw new Error(`Checkout is ${commit}; expected pinned ${manifest.commit}.`);
for (const file of filters) {
  if (!existsSync(resolve(checkout, file))) throw new Error(`Test path not found in upstream checkout: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Install upstream's own frozen dependencies with upstream's exact Yarn

const upstreamPackage = JSON.parse(readFileSync(join(checkout, "package.json"), "utf8"));
const yarnVersion = /^yarn@(\d+\.\d+\.\d+)/.exec(upstreamPackage.packageManager ?? "")?.[1];
if (values.install) {
  if (!yarnVersion) throw new Error(`Upstream packageManager is not an exact Yarn: ${upstreamPackage.packageManager}`);
  const yarn = join(checkout, ".yarn/releases", `yarn-${yarnVersion}.cjs`);
  // Third-party lifecycle scripts off, lockfile immutable; `workspaces focus` installs only what
  // the React Aria tests (and the Spectrum Provider some of them render) need.
  const env = { YARN_ENABLE_SCRIPTS: "false", YARN_ENABLE_IMMUTABLE_INSTALLS: "true" };
  await checked(process.execPath, [yarn, "workspaces", "focus", ...manifest.workspaces], checkout, env);
  // Upstream's own root postinstall: patch-package (incl. its user-event patch, applied by Yarn's
  // patch: protocol either way) and the generated @spectrum-icons sources some tests import.
  await checked(process.execPath, [yarn, "postinstall"], checkout, env);
}
const jestBin = join(checkout, "node_modules/jest/bin/jest.js");
if (!existsSync(jestBin)) throw new Error("Upstream dependencies are missing. Rerun with --install.");

function installedVersion(name: string): string | null {
  const pkg = join(checkout, "node_modules", name, "package.json");
  return existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")).version : null;
}
const versions = Object.fromEntries(
  [
    "jest",
    "jest-environment-jsdom",
    "jsdom",
    "@swc/jest",
    "react",
    "react-dom",
    "@testing-library/react",
    "@testing-library/dom",
    "@testing-library/user-event",
    "@testing-library/jest-dom",
  ].map((name) => [name, installedVersion(name)]),
);

// The ctrl-dom modes run the published packages (../release.ts): `pnpm build` (unless --no-build),
// then copies of @ctrl/dom and @ctrl/dom-jest-environment in the checkout's node_modules, linked
// to the React the tested packages resolve (Yarn hoists it to the root) and to the checkout's own
// Jest. The installed copy cannot change mid-run, so no source fingerprint is needed.
const ctrlDomModes = modes.some((m) => m !== "jsdom");
if (ctrlDomModes) buildRelease(values.build!);
const installed = ctrlDomModes
  ? installRelease(checkout, {
      from: [join(checkout, "packages/react-aria-components"), join(checkout, "packages/react-aria"), checkout],
      jest: true,
    })
  : null;
const releaseInfo = ctrlDomModes ? describeRelease() : null;

// ---------------------------------------------------------------------------------------------
// 3. Generate the per-mode wrapper Jest config (no upstream file is edited)

const output = join(here, "output");
const results = join(here, "results");
// Generated configs live in an untracked directory inside the checkout (next to upstream's
// jest.config.js, which they require); removed after the run.
const harness = join(checkout, ".ctrl-dom-harness");
rmSync(harness, { recursive: true, force: true });
mkdirSync(harness, { recursive: true });

/**
 * `preset: "@ctrl/dom"`'s moduleNameMapper (release/ctrl-dom/jest-preset.cjs, read from the
 * installed copy): @testing-library/* to the package's CommonJS bundles, grouped by --shims name.
 * A --shims subset maps only the named packages, with `testEnvironment` set directly.
 */
const presetMapper: Record<string, Record<string, string>> = {};
if (installed) {
  const { moduleNameMapper } = createRequire(import.meta.url)(join(installed.dom, "jest-preset.cjs"));
  for (const [find, file] of Object.entries<string>(moduleNameMapper)) {
    const name = /^\^@testing-library\/([a-z-]+)/.exec(find)?.[1];
    if (!name || !(SHIM_PACKAGES as readonly string[]).includes(name))
      throw new Error(`Unexpected @ctrl/dom jest-preset mapping ${find}; update downstream/react-aria/run.ts`);
    (presetMapper[name] ??= {})[find] = file;
  }
}

/**
 * Upstream's resolver (lib/jestResolver.js) deletes `exports` from every package but React Aria's,
 * Spectrum's and Stately's, so Jest would resolve `@ctrl/dom` to its ES module `main` and find none
 * of the subpaths the bundles `require` (`@ctrl/dom/internal`, `/aria`, `/testing-library`, ...).
 * These entries put back what the installed package's `exports` give `require`: what Jest resolves
 * on its own, without that resolver. A user with upstream's resolver needs the same.
 */
const exportsMapper: Record<string, string> = {};
if (installed) {
  const { exports } = JSON.parse(readFileSync(join(installed.dom, "package.json"), "utf8"));
  for (const [subpath, target] of Object.entries<string | { require?: string }>(exports)) {
    const file = typeof target === "string" ? target : target.require;
    if (file) exportsMapper[`^@ctrl/dom${subpath.slice(1).replaceAll(".", "\\.")}$`] = join(installed.dom, file);
  }
}

// The probe and the triage environment are copied next to the configs, inside the checkout, so
// their bare imports resolve like an upstream test's: @ctrl/* to the installed release. The
// reporter too: a single test file runs in-band, and the module-load guard then sees it.
for (const file of ["probe.cjs", "json-reporter.cjs"]) copyFileSync(join(here, file), join(harness, file));
if (envTriage) copyFileSync(join(here, "jest-environment.mjs"), join(harness, "jest-environment.mjs"));

function writeHarness(mode: Mode): string {
  const config = join(harness, `${mode}.config.cjs`);
  const ctrlDom = mode !== "jsdom";
  const full = mode === "ctrl-dom-full";
  // ctrl-dom: the environment alone. ctrl-dom-full: the preset, or with a --shims subset the
  // environment plus the preset's entries for those packages. --triage: its subclass of the
  // installed environment (jest-environment.mjs) as testEnvironment, the preset otherwise unchanged.
  const usePreset = full && allShims;
  const environment = envTriage ? join(harness, "jest-environment.mjs") : "@ctrl/dom-jest-environment";
  const mapper = {
    ...(ctrlDom ? exportsMapper : {}),
    ...(full && !allShims ? Object.assign({}, ...[...shimSet].map((s) => presetMapper[s])) : {}),
  };
  const settings = ["testEnvironment: upstreamEnvironment,"];
  if (ctrlDom) {
    settings[0] = `// Instead of upstream's testEnvironment: 'jsdom' (which would also override the preset's).`;
    if (usePreset) settings.push(`preset: '@ctrl/dom',`);
    if (!usePreset || envTriage) settings.push(`testEnvironment: ${JSON.stringify(environment)},`);
  }
  writeFileSync(
    config,
    `// Generated by downstream/react-aria/run.ts for mode ${mode}. Wraps upstream's jest.config.js unmodified.
'use strict';
const upstream = require('../jest.config.js');
// \`projects: ['<rootDir>']\` would make Jest reload upstream's own (jsdom) config and ignore this
// wrapper; junit output would be written into the checkout. Everything else is upstream's,
// testEnvironmentOptions, resolver and transform included.
const { projects, reporters, testEnvironment: upstreamEnvironment, ...base } = upstream;
if (upstreamEnvironment !== 'jsdom') throw new Error('Upstream testEnvironment changed; update downstream/react-aria/run.ts');
module.exports = {
  ...base,
  rootDir: ${JSON.stringify(checkout)},
  reporters: ['default'],${ctrlDom && triageShims?.includes("isolate") ? "\n  // --triage isolate: recycle the worker after every test file\n  workerIdleMemoryLimit: 1," : ""}
  cacheDirectory: ${JSON.stringify(join(checkout, "node_modules/.cache/jest-ctrl-dom", mode))},
  ${settings.join("\n  ")}
  setupFilesAfterEnv: [${JSON.stringify(join(harness, "probe.cjs"))}, ...base.setupFilesAfterEnv],
  moduleNameMapper: { ...base.moduleNameMapper, ...${JSON.stringify(mapper, null, 4)} },
};
`,
  );
  return config;
}

// ---------------------------------------------------------------------------------------------
// 4. Run each mode

interface Assertion {
  key: string;
  file: string;
  component: string;
  name: string;
  status: string;
  messages: string[];
}

interface ModeRun {
  mode: Mode;
  code: number | null;
  signal: string | null;
  wallMs: number;
  peakRssBytes: number | null;
  reportFound: boolean;
  passed?: number;
  failed?: number;
  skipped?: number;
  total?: number;
  files?: number;
  suiteErrors?: Array<{ file: string; message: string }>;
  assertions?: Map<string, Assertion>;
  receipts?: number;
  receiptFiles?: Set<string>;
  receiptErrors?: string[];
  reactIds?: string[];
  /** Test files whose module-load record (probe.cjs afterAll) was written. */
  loadRecords?: number;
  /** Modules loaded from this repository outside the checkout (our sources, dists, release/). */
  workspaceLoads?: string[];
  /** Stock @testing-library/{react,dom,user-event,jest-dom} modules loaded. */
  stockTestingLibrary?: string[];
}

function componentOf(file: string): string {
  let m = /packages\/react-aria-components\/test\/([^/.]+)/.exec(file);
  if (m) return `RAC/${m[1]}`;
  m = /packages\/react-aria\/test\/([^/]+)\//.exec(file);
  if (m) return `react-aria/${m[1]}`;
  return "(other)";
}

function collect(report: any): Map<string, Assertion> {
  const out = new Map<string, Assertion>();
  for (const file of report.testResults ?? []) {
    const rel = relative(checkout, file.name);
    const seen = new Map<string, number>();
    for (const t of file.assertionResults ?? []) {
      const n = (seen.get(t.fullName) ?? 0) + 1;
      seen.set(t.fullName, n);
      const key = `${rel} :: ${t.fullName}${n > 1 ? ` [${n}]` : ""}`;
      const status =
        t.status === "pending" || t.status === "todo" || t.status === "skipped" || t.status === "disabled"
          ? "skipped"
          : t.status;
      out.set(key, {
        key,
        file: rel,
        component: componentOf(rel),
        name: t.fullName,
        status,
        messages: t.failureMessages ?? [],
      });
    }
  }
  return out;
}

const readJsonl = (path: string): any[] =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

const runs: ModeRun[] = [];
mkdirSync(output, { recursive: true });

try {
  for (const mode of modes) {
    const modeOut = join(output, mode);
    // Stale reports must never masquerade as passes.
    rmSync(modeOut, { recursive: true, force: true });
    mkdirSync(modeOut, { recursive: true });
    const config = writeHarness(mode);
    const jsonPath = join(modeOut, "report.json");
    const logPath = join(modeOut, "jest.log");
    const jestArgs = [
      jestBin,
      "--config",
      config,
      "--ci",
      // Cycle-safe replacement for `--json --outputFile` (see json-reporter.cjs).
      "--reporters",
      "default",
      "--reporters",
      join(harness, "json-reporter.cjs"),
      "--maxWorkers",
      String(workers),
      ...(values.grep ? ["--testNamePattern", values.grep] : []),
      ...filters,
    ];
    console.log(`\n=== React Aria ${preset}: ${mode} (unmodified upstream tests, ${workers} workers) ===`);
    const start = performance.now();
    // /usr/bin/time -l (macOS) reports the peak RSS of jest and the workers it reaps.
    const timed = existsSync("/usr/bin/time") && process.platform === "darwin";
    // process.execPath, not `node` from PATH: upstream's .nvmrc would select another Node via
    // version managers. Every mode runs on this Node (26+, needed by @ctrl/dom-jest-environment).
    const env = {
      // upstream's `yarn test` script
      STRICT_MODE: "1",
      VIRT_ON: "1",
      FORCE_COLOR: "0",
      // Inherited CI sharding variables must never silently shrink the selection.
      CI_NODE_TOTAL: undefined,
      CI_NODE_INDEX: undefined,
      CTRL_DOM_RA_JSON: jsonPath,
      CTRL_DOM_RA_TRIAGE: mode === "jsdom" ? "" : (triageShims ?? []).join(","),
      CTRL_DOM_RA_MODE: mode,
      CTRL_DOM_RA_REPO: repo,
      CTRL_DOM_RA_CHECKOUT: checkout,
      CTRL_DOM_RA_DOM: installed?.dom ?? "",
      CTRL_DOM_RA_SHIMS: mode === "ctrl-dom-full" ? [...shimSet].join(",") : "",
      CTRL_DOM_RA_RECEIPTS: join(modeOut, "environments.jsonl"),
      CTRL_DOM_RA_LOADS: join(modeOut, "loads.jsonl"),
    };
    const result = await run(
      timed ? "/usr/bin/time" : process.execPath,
      timed ? ["-l", process.execPath, ...jestArgs] : jestArgs,
      checkout,
      logPath,
      env,
    );
    const wallMs = Math.round(performance.now() - start);
    const log = readFileSync(logPath, "utf8");
    const rss = /(\d+)\s+maximum resident set size/.exec(log);
    const r: ModeRun = {
      mode,
      code: result.code,
      signal: result.signal,
      wallMs,
      peakRssBytes: rss ? Number(rss[1]) : null,
      reportFound: existsSync(jsonPath),
    };
    if (r.reportFound) {
      const report = JSON.parse(readFileSync(jsonPath, "utf8"));
      r.assertions = collect(report);
      const statuses = [...r.assertions.values()].map((a) => a.status);
      r.passed = statuses.filter((s) => s === "passed").length;
      r.failed = statuses.filter((s) => s === "failed").length;
      r.skipped = statuses.filter((s) => s === "skipped").length;
      r.total = statuses.length;
      r.files = report.testResults.length;
      r.suiteErrors = report.testResults
        .filter((f: any) => f.status === "failed" && (f.assertionResults?.length ?? 0) === 0)
        .map((f: any) => ({
          file: relative(checkout, f.name),
          message: stripVTControlCharacters(String(f.message ?? ""))
            .trim()
            .split("\n")
            .slice(0, 8)
            .join("\n"),
        }));
    }
    const receipts = readJsonl(join(modeOut, "environments.jsonl"));
    r.receipts = receipts.length;
    r.receiptFiles = new Set(receipts.filter((x) => !x.error).map((x) => relative(checkout, x.testPath)));
    r.receiptErrors = [...new Set(receipts.filter((x) => x.error).map((x) => x.error as string))];
    r.reactIds = [...new Set(receipts.map((x) => x.react as string))];
    const loads = readJsonl(join(modeOut, "loads.jsonl"));
    r.loadRecords = loads.length;
    r.workspaceLoads = [...new Set(loads.flatMap((x) => x.workspace as string[]))];
    r.stockTestingLibrary = [...new Set(loads.flatMap((x) => x.stockTestingLibrary as string[]))];
    runs.push(r);
    writeFileSync(
      join(modeOut, "summary.json"),
      JSON.stringify(
        {
          ...r,
          assertions: undefined,
          receiptFiles: r.receiptFiles.size,
          commit,
          preset,
          filters,
          versions,
          release: mode === "jsdom" ? undefined : { built: releaseInfo, ...installed },
          node: process.version,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `${mode}: ${r.passed ?? "?"} passed, ${r.failed ?? "?"} failed, ${r.skipped ?? "?"} skipped in ${(wallMs / 1000).toFixed(1)}s` +
        (r.peakRssBytes ? `, peak RSS ${(r.peakRssBytes / 2 ** 20).toFixed(0)} MiB` : ""),
    );
  }
} finally {
  rmSync(harness, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------
// 5. Summary report

/** Normalized first line of a failure: the error signature used for clustering. */
export function signature(message: string): string {
  const lines = stripVTControlCharacters(message)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let line = lines[0] ?? "(no message)";
  // Jest's matcher failures start with `expect(x).toY()`; the next lines carry the substance.
  if (line.startsWith("expect(") && lines[1]) line = `${line} ${lines.slice(1, 3).join(" ")}`;
  if (line.length > 180) line = line.slice(0, 180);
  return line
    .replace(/\b\d+(\.\d+)?(px|ms)?\b/g, "N")
    .replace(/"[^"]{40,}"/g, '"…"')
    .replace(/'[^']{40,}'/g, "'…'");
}

// Module-load guards (probe.cjs records every module a test file's registry and its worker loaded):
// nothing from this repository outside the checkout, and in ctrl-dom-full no stock Testing Library
// entry point, the file a bare `@testing-library/*` specifier or public subpath resolves to: one
// loaded means an import escaped the preset's mapping. Deeper files are not entry points: a
// third-party add-on reaching into stock internals loads them whatever the mapping says
// (shadow-dom-testing-library requires `@testing-library/dom/dist/role-helpers`, as a user's
// suite would with the preset). The report lists those.
const STOCK_ENTRY =
  /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\/dist\/(?:(?:cjs|esm)\/)?(?:index|pure|matchers|jest-globals)\.m?js$/;
const guardFailures: string[] = [];
for (const r of runs) {
  if (r.workspaceLoads?.length)
    guardFailures.push(`${r.mode}: loaded from this workspace: ${r.workspaceLoads.join(", ")}`);
  const stockEntries = r.stockTestingLibrary?.filter((file) => STOCK_ENTRY.test(file)) ?? [];
  if (r.mode === "ctrl-dom-full" && allShims && stockEntries.length)
    guardFailures.push(`ctrl-dom-full: stock Testing Library loaded: ${stockEntries.join(", ")}`);
  if ((r.receipts ?? 0) > 0 && r.loadRecords === 0) guardFailures.push(`${r.mode}: no module-load records`);
}
for (const failure of guardFailures) console.error(`guard failed: ${failure}`);

const date = new Date().toLocaleDateString("sv-SE");
const reportPath = join(results, `${date}-${preset}${triageShims ? "-triage" : ""}.md`);
if (values.report) {
  mkdirSync(results, { recursive: true });
  rmSync(reportPath, { force: true });
  const baseline = runs.find((r) => r.mode === "jsdom")?.assertions;
  const mib = (b: number | null): string => (b ? `${(b / 2 ** 20).toFixed(0)} MiB` : "n/a");
  const md: string[] = [];
  md.push(`# React Aria downstream: \`${preset}\` (${date})`, "");
  if (triageShims) {
    md.push(
      `> **TRIAGE MODE (\`--triage ${triageShims.join(",")}\`)**: ctrl-dom modes ran with jest-environment.mjs's triage shims (workarounds for jest-environment blockers already filed in TRIAGE.md). These are not compatibility results.`,
      "",
    );
  }
  md.push(
    `- upstream: ${manifest.repository.replace(/\.git$/, "")} @ \`${commit}\` (${commitInfo[0]}) — ${commitInfo[1]}`,
    `- pinned: \`${manifest.commit}\`${commit === manifest.commit ? "" : " (**--latest: differs from pin**)"}`,
    `- filters: ${filters.map((f) => `\`${f}\``).join(", ")}`,
    `- node ${process.version}, Jest workers ${workers}, STRICT_MODE=1 VIRT_ON=1, upstream versions: ${Object.entries(
      versions,
    )
      .map(([k, v]) => `${k}@${v}`)
      .join(", ")}`,
    `- @ctrl/dom: the published packages, installed in the checkout (${releaseInfo ?? "not used"}); ctrl-dom: \`testEnvironment: "@ctrl/dom-jest-environment"\`; ctrl-dom-full: ${allShims ? '`preset: "@ctrl/dom"`' : `\`testEnvironment\` + the preset's mapping for ${[...shimSet].map((x) => `@testing-library/${x}`).join(", ")}`}${envTriage ? "; testEnvironment: jest-environment.mjs (triage subclass of the installed environment)" : ""}; \`@ctrl/dom\` subpaths mapped to its \`require\` exports (upstream's resolver strips \`exports\`)`,
    `- guards: ${guardFailures.length ? "**FAILED** — " + guardFailures.join("; ") : "the installed @ctrl/dom with a single instance and one React (probe), nothing loaded from this workspace, ctrl-dom-full loads no stock Testing Library — all OK"}`,
    "",
  );
  md.push("## Per-mode results", "");
  md.push(
    "| mode | passed | failed | skipped | total | files | suite errors | exit | wall | peak RSS | env receipts | notes |",
  );
  md.push("| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --- |");
  for (const r of runs) {
    const notes: string[] = [];
    if (!r.reportFound) notes.push("**no JSON report**");
    if (r.reactIds?.length) notes.push(r.reactIds.length === 1 ? "1 React" : `**${r.reactIds.length} React paths**`);
    if (r.receiptErrors?.length) notes.push(`**probe errors: ${r.receiptErrors.join("; ")}**`);
    if ((r.loadRecords ?? 0) < (r.receiptFiles?.size ?? 0))
      notes.push(`module-load records for ${r.loadRecords}/${r.receiptFiles!.size} files`);
    if (r.mode === "ctrl-dom-full")
      notes.push(
        `stock TL modules: ${r.stockTestingLibrary?.length ?? "?"} (entry points: ${r.stockTestingLibrary?.filter((file) => STOCK_ENTRY.test(file)).length ?? "?"}; the rest are add-ons' deep imports)`,
      );
    md.push(
      `| ${r.mode} | ${r.passed ?? "?"} | ${r.failed ?? "?"} | ${r.skipped ?? "?"} | ${r.total ?? "?"} | ${r.files ?? "?"} | ${r.suiteErrors?.length ?? "?"} | ${r.code ?? r.signal} | ${(r.wallMs / 1000).toFixed(1)}s | ${mib(r.peakRssBytes)} | ${r.receipts ?? 0} | ${notes.join("; ")} |`,
    );
  }
  md.push("");

  for (const r of runs) {
    if (!r.assertions) continue;
    const failures = [...r.assertions.values()].filter((a) => a.status === "failed");
    md.push(`## ${r.mode}`, "");
    if (r.suiteErrors?.length) {
      md.push("### Suite errors (file failed to load)", "");
      for (const e of r.suiteErrors) md.push(`- \`${e.file}\`: ${signature(e.message.replace(/^●.*$/m, ""))}`);
      md.push("");
    }
    if (baseline && r.mode !== "jsdom") {
      const regress = [...r.assertions.values()].filter(
        (a) => a.status === "failed" && baseline.get(a.key)?.status === "passed",
      );
      const missing = [...baseline.keys()].filter((k) => !r.assertions!.has(k));
      const added = [...r.assertions.keys()].filter((k) => !baseline.has(k));
      const newSkips = [...r.assertions.values()].filter(
        (a) => a.status === "skipped" && baseline.get(a.key)?.status === "passed",
      );
      const fixed = [...r.assertions.values()].filter(
        (a) => a.status === "passed" && baseline.get(a.key)?.status === "failed",
      );
      md.push(
        `Compared with jsdom: **${regress.length} pass on jsdom but fail here**, ${missing.length} missing, ${added.length} added, ${newSkips.length} newly skipped, ${fixed.length} fail on jsdom but pass here.`,
        "",
      );
      if (regress.length) {
        md.push("### Pass on jsdom, fail here", "");
        md.push("<details><summary>" + regress.length + " tests</summary>", "");
        for (const a of regress) md.push(`- \`${a.key}\` — ${signature(a.messages[0] ?? "")}`);
        md.push("", "</details>", "");
      }
      if (missing.length) {
        md.push("<details><summary>missing vs jsdom (" + missing.length + ")</summary>", "");
        for (const k of missing.slice(0, 300)) md.push(`- \`${k}\``);
        md.push("", "</details>", "");
      }
    }
    if (failures.length) {
      const byComponent = new Map<string, number>();
      const bySignature = new Map<string, { count: number; components: Set<string>; example: string }>();
      for (const f of failures) {
        byComponent.set(f.component, (byComponent.get(f.component) ?? 0) + 1);
        const sig = signature(f.messages[0] ?? "");
        const entry = bySignature.get(sig) ?? { count: 0, components: new Set(), example: f.key };
        entry.count++;
        entry.components.add(f.component);
        bySignature.set(sig, entry);
      }
      md.push("### Failures by component", "", "| component | failed |", "| --- | --: |");
      for (const [c, n] of [...byComponent].sort((a, b) => b[1] - a[1])) md.push(`| ${c} | ${n} |`);
      md.push(
        "",
        "### Failures by error signature",
        "",
        "| count | signature | components | example |",
        "| --: | --- | --- | --- |",
      );
      for (const [sig, e] of [...bySignature].sort((a, b) => b[1].count - a[1].count)) {
        md.push(
          `| ${e.count} | ${sig.replace(/\|/g, "\\|").replace(/`/g, "'")} | ${[...e.components].slice(0, 8).join(", ")}${e.components.size > 8 ? ", …" : ""} | \`${e.example.replace(/\|/g, "\\|")}\` |`,
        );
      }
      md.push("");
    } else md.push("No failing tests.", "");
  }
  md.push("Raw Jest JSON, logs and probe receipts: `downstream/react-aria/output/<mode>/` (gitignored).", "");
  writeFileSync(reportPath, md.join("\n"));
  console.log(`\nReport: ${relative(repo, reportPath)}`);
}

// Exit non-zero when a run produced no report, a test file ran without a passing identity probe,
// a module-load guard failed, the jsdom baseline fails, or the discovered test set differs from
// jsdom (assertion failures alone are expected for ctrl-dom modes).
const baselineRun = runs.find((r) => r.mode === "jsdom");
process.exitCode =
  guardFailures.length > 0 ||
  runs.some(
    (r) =>
      !r.reportFound ||
      (r.receiptErrors?.length ?? 0) > 0 ||
      ((r.files ?? 0) > (r.suiteErrors?.length ?? 0) && r.receipts === 0) ||
      (r.mode === "jsdom" && r.code !== 0) ||
      (baselineRun?.assertions && r.assertions && r.assertions.size !== baselineRun.assertions.size),
  )
    ? 1
    : 0;
