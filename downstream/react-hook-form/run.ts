#!/usr/bin/env node
// react-hook-form downstream suite: run the unmodified upstream react-hook-form Jest `Web` project
// (forms: register/Controller/useFieldArray/useWatch/handleSubmit/validation, ~2k tests) on
//   jsdom     upstream baseline (jest-fixed-jsdom, upstream's config unchanged)
//   ctrl-dom   `testEnvironment: "@ctrl/dom-jest-environment"` (stock Testing Library from upstream's lockfile)
//   ctrl-dom-full  `preset: "@ctrl/dom"`: the environment plus @ctrl/dom's Testing Library, user-event
//             and jest-dom mapped over @testing-library/{react,dom,user-event,jest-dom}
// Both install `pnpm build`'s release/ (@ctrl/dom, @ctrl/dom-jest-environment) into the checkout
// (../release.ts) and configure it as docs/npm-readme.md tells Jest users: never our TypeScript
// sources or per-package dist files.
//
//   node downstream/react-hook-form/run.ts [--install] [--latest] [--preset smoke|all]
//        [--files a,b] [--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--rounds N] [--no-build] [--no-report]
//
// Copied from downstream/react-aria/run.ts (kept independent so the other runners stay stable):
// pinned commit (manifest.json), unmodified upstream tests (refuses tracked local changes),
// upstream's frozen pnpm-lock.yaml + the pnpm its CI uses, fresh reports, every ctrl-dom mode compared
// with the jsdom baseline. See README.md.

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  packageManager: string;
  project: string;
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
    rounds: { type: "string", default: "1" },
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
    "node downstream/react-hook-form/run.ts [--install] [--latest] [--preset smoke|all | --files a,b] " +
      "[--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--rounds N] [--checkout PATH] [--no-build] [--no-report] " +
      "[--shims react,dom,user-event,jest-dom] [--grep TEST_NAME_PATTERN]",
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
const rounds = Number(values.rounds);
if (!Number.isSafeInteger(workers) || workers < 1) throw new Error("--workers must be a positive integer");
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("--rounds must be a positive integer");
const shimSet = new Set(
  values
    .shims!.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
for (const s of shimSet) if (!(SHIM_PACKAGES as readonly string[]).includes(s)) throw new Error(`Unknown shim ${s}`);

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
// 1. Mirror upstream at the pinned commit (or upstream master with --latest)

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
if (git(["status", "--porcelain", "--untracked-files=no"])) {
  throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
}
for (const file of filters) {
  if (!existsSync(resolve(checkout, file))) throw new Error(`Test path not found in upstream checkout: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Install upstream's own frozen dependencies

if (values.install) {
  // Upstream's package.json has no packageManager field: manifest.json pins the pnpm its CI uses.
  // Lockfile frozen, lifecycle scripts off (husky's `prepare`, @swc/core's postinstall: @swc/core
  // ships its native binding as an optional dependency, so it works without the script).
  await checked(
    "npx",
    ["--yes", manifest.packageManager, "install", "--frozen-lockfile", "--ignore-scripts"],
    checkout,
  );
}
const jestBin = join(checkout, "node_modules/jest/bin/jest.js");
if (!existsSync(jestBin)) throw new Error("Upstream dependencies are missing. Rerun with --install.");

function installedVersion(name: string): string | null {
  for (const base of [
    checkout,
    join(checkout, "node_modules/jest-fixed-jsdom"),
    join(checkout, "node_modules/jest-environment-jsdom"),
  ]) {
    const pkg = join(base, "node_modules", name, "package.json");
    if (existsSync(pkg)) return JSON.parse(readFileSync(pkg, "utf8")).version;
  }
  const prefix = name.replace("/", "+") + "@";
  const hit = readdirSync(join(checkout, "node_modules/.pnpm")).find((d) => d.startsWith(prefix));
  return hit ? hit.slice(prefix.length).split("_")[0] : null;
}
const versions = Object.fromEntries(
  [
    "jest",
    "jest-environment-jsdom",
    "jest-fixed-jsdom",
    "jsdom",
    "@swc/jest",
    "react",
    "react-dom",
    "@testing-library/react",
    "@testing-library/dom",
    "@testing-library/jest-dom",
  ].map((name) => [name, installedVersion(name)]),
);

// ---------------------------------------------------------------------------------------------
// 3. Install the published @ctrl/dom and generate the per-mode wrapper Jest config (no upstream
//    file is edited)

// The ctrl-dom modes run the published packages (../release.ts): `pnpm build` (unless --no-build),
// then copies of release/ctrl-dom and release/dom-jest-environment in the checkout's node_modules,
// linked to upstream's own React and Jest. Jest resolves `@ctrl/dom-jest-environment` and
// `preset: "@ctrl/dom"` from the checkout like any dependency; the environment and the DOM bundles
// are plain `.js`/`.cjs` under node_modules, which upstream's SWC transform (`^.+\.tsx?$`) and
// transformIgnorePatterns leave alone. Inside the test registry, `@ctrl/dom` and
// `@ctrl/dom/internal` resolve to the package's bridges, which hand out the environment's DOM
// instance, and the bundles' `react` imports reach upstream's single React through the links.
const ctrlDomModes = modes.some((m) => m !== "jsdom");
if (ctrlDomModes) buildRelease(values.build!);
// react-hook-form is the checkout root: its React is the one the tests use.
const installed = ctrlDomModes ? installRelease(checkout, { from: [checkout], jest: true }) : null;
const releaseInfo = ctrlDomModes ? describeRelease() : null;

// ctrl-dom-full with every --shims package is plain `preset: "@ctrl/dom"`. A subset (for bisecting)
// cannot be a preset, which maps all four: it sets the preset's testEnvironment and only the named
// packages' entries of the installed preset's moduleNameMapper.
const allShims = shimSet.size === SHIM_PACKAGES.length;
const presetMapper: Record<string, string> = installed
  ? createRequire(import.meta.url)(join(installed.dom, "jest-preset.cjs")).moduleNameMapper
  : {};
const shimOf = (pattern: string): string | undefined => /^\^@testing-library\/([a-z-]+)(\/|\$)/.exec(pattern)?.[1];
if (installed)
  for (const s of SHIM_PACKAGES)
    if (!Object.keys(presetMapper).some((p) => shimOf(p) === s))
      throw new Error(`@ctrl/dom's jest-preset no longer maps @testing-library/${s}; update this runner`);
const subsetMapper = Object.fromEntries(Object.entries(presetMapper).filter(([p]) => shimSet.has(shimOf(p)!)));

const output = join(here, "output");
const results = join(here, "results");
// Generated configs live in an untracked directory inside the checkout; removed after the run.
const harness = join(checkout, ".ctrl-dom-harness");
rmSync(harness, { recursive: true, force: true });
mkdirSync(harness, { recursive: true });

// The probe and the reporter are copied next to the configs: the probe's bare imports resolve like
// an upstream test's, and nothing Jest loads lives in this repository outside the checkout (the
// workspace-load guard in probe.cjs checks exactly that; a single test file runs in band, in the
// process that loaded the reporter).
copyFileSync(join(here, "probe.cjs"), join(harness, "probe.cjs"));
copyFileSync(join(here, "json-reporter.cjs"), join(harness, "json-reporter.cjs"));

/** The ctrl-dom modes' Jest options, as a user moving off jest-fixed-jsdom writes them. */
function ctrlDomOptions(mode: Mode): string {
  const environment =
    mode === "ctrl-dom-full" && allShims ? `preset: '@ctrl/dom',` : `testEnvironment: '@ctrl/dom-jest-environment',`;
  const mapper =
    mode === "ctrl-dom-full" && !allShims
      ? `
  // --shims subset: the installed preset's entries for ${[...shimSet].join(", ")}.
  moduleNameMapper: { ...web.moduleNameMapper, ...${JSON.stringify(subsetMapper, null, 4)} },`
      : "";
  return `${environment}
  // Kept from upstream: testEnvironmentOptions (customExportConditions). Added: nodeFetch, because
  // jest-fixed-jsdom is jest-environment-jsdom plus Node's fetch/Request/Response/streams/TextEncoder…
  // on the test global; @ctrl/dom-jest-environment's equivalent is nodeFetch (the rest it always keeps).
  testEnvironmentOptions: { ...web.testEnvironmentOptions, nodeFetch: true },${mapper}`;
}

function writeHarness(mode: Mode): string {
  const config = join(harness, `${mode}.config.cjs`);
  const ctrlDom = mode !== "jsdom";
  writeFileSync(
    config,
    `// Generated by downstream/react-hook-form/run.ts for mode ${mode}. Wraps upstream's jest config unmodified.
'use strict';
const upstream = require('../scripts/jest/jest.config.js');
// Only the DOM project (upstream's \`TEST_ENV=web\`); \`Server\` runs on testEnvironment node.
const project = upstream.projects.find((p) => (p.displayName?.name ?? p.displayName) === ${JSON.stringify(manifest.project)});
if (!project) throw new Error('Upstream jest config has no ${manifest.project} project; update downstream/react-hook-form/run.ts');
if (project.testEnvironment !== 'jest-fixed-jsdom') throw new Error('Upstream testEnvironment changed (' + project.testEnvironment + '); update downstream/react-hook-form/run.ts');
${
  ctrlDom
    ? `// Upstream's testEnvironment line is dropped, as a user switching environments would: Jest spreads
// the config over a preset, so any testEnvironment key (even undefined) would beat the preset's.
const { testEnvironment, ...web } = project;`
    : "const web = project;"
}
module.exports = {
  ...web,
  displayName: undefined,
  rootDir: ${JSON.stringify(checkout)},
  reporters: ['default'],
  cacheDirectory: ${JSON.stringify(join(checkout, "node_modules/.cache/jest-ctrl-dom", mode))},
  ${ctrlDom ? ctrlDomOptions(mode) : ""}
  setupFilesAfterEnv: [${JSON.stringify(join(harness, "probe.cjs"))}, ...(web.setupFilesAfterEnv ?? [])],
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
  receiptErrors?: string[];
  reactIds?: string[];
  /** Test files whose loaded modules probe.cjs checked (its afterAll). */
  loadChecks?: number;
  /** Modules loaded from this repository outside the checkout (our sources, per-package dists). */
  workspaceLoads?: string[];
  /** Stock @testing-library/{react,dom,user-event,jest-dom} modules ctrl-dom-full loaded. */
  stockTestingLibrary?: string[];
  wallSamples?: number[];
  rssSamples?: number[];
  /** Tests whose status differed between rounds (intermittent on this engine). */
  unstable?: string[];
}

/** `useForm`, `useForm/handleSubmit`, `logic/validateField`, … */
function componentOf(file: string): string {
  const m = /^src\/(?:(.+)\/)?__tests__\/(.+?)\.test\.tsx?$/.exec(file);
  return m ? [m[1], m[2]].filter(Boolean).join("/") : "(other)";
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

// --rounds N interleaves the modes so load from other processes hits every mode alike; wall/RSS
// are medians, counts/failures come from the last round (tests that flip between rounds are listed).
try {
  for (let round = 1; round <= rounds; round++)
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
      console.log(
        `\n=== react-hook-form ${preset}: ${mode}, round ${round}/${rounds} (unmodified upstream tests, ${workers} workers) ===`,
      );
      const start = performance.now();
      // /usr/bin/time -l (macOS) reports the peak RSS of jest and the workers it reaps.
      const timed = existsSync("/usr/bin/time") && process.platform === "darwin";
      // process.execPath, not `node` from PATH: every mode runs on this Node (26+, needed by
      // @ctrl/dom-jest-environment); upstream's CI uses Node 22.
      const env = {
        FORCE_COLOR: "0",
        TZ: "UTC",
        CTRL_DOM_RHF_JSON: jsonPath,
        CTRL_DOM_RHF_MODE: mode,
        CTRL_DOM_RHF_REPO: repo,
        CTRL_DOM_RHF_CHECKOUT: checkout,
        CTRL_DOM_RHF_DOM: installed?.dom ?? "",
        CTRL_DOM_RHF_JEST_ENVIRONMENT: installed?.jestEnvironment ?? "",
        CTRL_DOM_RHF_SHIMS: mode === "ctrl-dom-full" ? [...shimSet].join(",") : "",
        CTRL_DOM_RHF_RECEIPTS: join(modeOut, "environments.jsonl"),
        CTRL_DOM_RHF_LOADS: join(modeOut, "loads.jsonl"),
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
      r.receiptErrors = [...new Set(receipts.filter((x) => x.error).map((x) => x.error as string))];
      r.reactIds = [...new Set(receipts.map((x) => x.react as string))];
      const loads = readJsonl(join(modeOut, "loads.jsonl"));
      r.loadChecks = loads.length;
      r.workspaceLoads = [...new Set(loads.flatMap((x) => x.workspace as string[]))];
      r.stockTestingLibrary = [...new Set(loads.flatMap((x) => (x.stockTestingLibrary ?? []) as string[]))];
      const previous = runs.find((x) => x.mode === mode);
      r.wallSamples = [...(previous?.wallSamples ?? []), wallMs];
      r.rssSamples = [...(previous?.rssSamples ?? []), ...(r.peakRssBytes ? [r.peakRssBytes] : [])];
      r.unstable = [...(previous?.unstable ?? [])];
      if (previous?.assertions && r.assertions) {
        for (const [key, a] of r.assertions) {
          const was = previous.assertions.get(key)?.status;
          if (was !== undefined && was !== a.status && !r.unstable.includes(key)) r.unstable.push(key);
        }
      }
      if (previous) runs.splice(runs.indexOf(previous), 1, r);
      else runs.push(r);
      writeFileSync(
        join(modeOut, "summary.json"),
        JSON.stringify(
          { ...r, assertions: undefined, round, rounds, commit, preset, filters, versions, node: process.version },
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
function signature(message: string): string {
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

// Run-level guards; any failure makes the exit code 1 (assertion failures alone do not).
const guardFailures: string[] = [];
for (const r of runs) {
  if (r.receiptErrors?.length) guardFailures.push(`${r.mode}: probe errors: ${r.receiptErrors.join("; ")}`);
  if ((r.reactIds?.length ?? 0) > 1) guardFailures.push(`${r.mode}: ${r.reactIds!.length} React paths`);
  if ((r.files ?? 0) > (r.suiteErrors?.length ?? 0) && r.receipts === 0)
    guardFailures.push(`${r.mode}: no environment receipts (probe never ran)`);
  if ((r.receipts ?? 0) > 0 && r.loadChecks === 0)
    guardFailures.push(`${r.mode}: no load checks (probe's afterAll never ran)`);
  if (r.workspaceLoads?.length)
    guardFailures.push(`${r.mode}: loaded from this repository outside the checkout: ${r.workspaceLoads.join(", ")}`);
  if (r.mode === "ctrl-dom-full" && allShims && r.stockTestingLibrary?.length)
    guardFailures.push(`ctrl-dom-full: stock Testing Library loaded: ${r.stockTestingLibrary.join(", ")}`);
}

const date = new Date().toLocaleDateString("sv-SE");
const reportPath = join(results, `${date}-${preset}.md`);
if (values.report) {
  mkdirSync(results, { recursive: true });
  rmSync(reportPath, { force: true });
  const baseline = runs.find((r) => r.mode === "jsdom")?.assertions;
  const mib = (b: number | null): string => (b ? `${(b / 2 ** 20).toFixed(0)} MiB` : "n/a");
  const median = (xs: number[]): number | null => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const wall = (r: ModeRun): string => {
    const xs = r.wallSamples ?? [r.wallMs];
    const sec = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
    return xs.length > 1 ? `${sec(median(xs)!)} (${sec(Math.min(...xs))}–${sec(Math.max(...xs))})` : sec(xs[0]);
  };
  const md: string[] = [];
  md.push(`# react-hook-form downstream: \`${preset}\` (${date})`, "");
  md.push(
    `- upstream: ${manifest.repository.replace(/\.git$/, "")} @ \`${commit}\` (${commitInfo[0]}) — ${commitInfo[1]}`,
    `- pinned: \`${manifest.commit}\`${commit === manifest.commit ? "" : " (**--latest: differs from pin**)"}`,
    `- Jest project: \`${manifest.project}\`; filters: ${filters.length ? filters.map((f) => `\`${f}\``).join(", ") : "(all files)"}`,
    `- node ${process.version}, Jest workers ${workers}, upstream versions: ${Object.entries(versions)
      .map(([k, v]) => `${k}@${v}`)
      .join(", ")}`,
    `- @ctrl/dom: the published packages (@ctrl/dom, @ctrl/dom-jest-environment), installed in the checkout (${releaseInfo ?? "not used"}); ctrl-dom: \`testEnvironment: "@ctrl/dom-jest-environment"\`; ctrl-dom-full: ${allShims ? '`preset: "@ctrl/dom"`' : `\`testEnvironment: "@ctrl/dom-jest-environment"\` + the preset's moduleNameMapper for ${[...shimSet].map((x) => `@testing-library/${x}`).join(", ")}`}; both keep upstream's testEnvironmentOptions and add \`nodeFetch: true\` (the jest-fixed-jsdom equivalent)`,
    `- measurement: ${rounds} round(s), modes interleaved; wall/peak RSS are ${rounds > 1 ? "medians (wall range in parentheses)" : "single samples"}`,
    `- guards: ${guardFailures.length ? "**FAILED** — " + guardFailures.join("; ") : "per test file: the right DOM, the installed @ctrl/dom and environment with a single DOM instance, one React, nothing loaded from this repository outside the checkout, ctrl-dom-full's Testing Library is @ctrl/dom's (no stock copy loaded) — all OK"}`,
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
    if (r.workspaceLoads?.length) notes.push(`**${r.workspaceLoads.length} modules loaded from this repository**`);
    if (r.unstable?.length) notes.push(`**${r.unstable.length} tests changed status between rounds**`);
    md.push(
      `| ${r.mode} | ${r.passed ?? "?"} | ${r.failed ?? "?"} | ${r.skipped ?? "?"} | ${r.total ?? "?"} | ${r.files ?? "?"} | ${r.suiteErrors?.length ?? "?"} | ${r.code ?? r.signal} | ${wall(r)} | ${mib(median(r.rssSamples ?? []))} | ${r.receipts ?? 0} | ${notes.join("; ")} |`,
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
      if (r.unstable?.length) {
        md.push("### Changed status between rounds", "");
        for (const k of r.unstable) md.push(`- \`${k}\``);
        md.push("");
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
      md.push("### Failures by test file", "", "| file | failed |", "| --- | --: |");
      for (const [c, n] of [...byComponent].sort((a, b) => b[1] - a[1])) md.push(`| ${c} | ${n} |`);
      md.push(
        "",
        "### Failures by error signature",
        "",
        "| count | signature | files | example |",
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
  md.push("Raw Jest JSON, logs and probe receipts: `downstream/react-hook-form/output/<mode>/` (gitignored).", "");
  writeFileSync(reportPath, md.join("\n"));
  console.log(`\nReport: ${relative(repo, reportPath)}`);
}

if (guardFailures.length) console.error(`\nGuard failures:\n- ${guardFailures.join("\n- ")}`);

// Exit non-zero when a run produced no report, a guard failed, the jsdom baseline fails, or the
// discovered test set differs from jsdom (assertion failures alone are expected for ctrl-dom modes).
const baselineRun = runs.find((r) => r.mode === "jsdom");
process.exitCode =
  runs.some(
    (r) =>
      !r.reportFound ||
      (r.mode === "jsdom" && r.code !== 0) ||
      (baselineRun?.assertions && r.assertions && r.assertions.size !== baselineRun.assertions.size),
  ) || guardFailures.length
    ? 1
    : 0;
