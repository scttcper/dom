#!/usr/bin/env node
// Base UI downstream suite: run the unmodified upstream `@base-ui/react` Vitest suite on
//   jsdom     upstream baseline, unchanged
//   ctrl-dom   the published @ctrl/dom with `ctrlDom({ testingLibrary: false })`: only the DOM
//             environment swapped (stock Testing Library from upstream's lockfile)
//   ctrl-dom-full  the published @ctrl/dom with `ctrlDom()`: its Testing Library packages aliased
//             over @testing-library/{react,dom,user-event,jest-dom}
// Both install `pnpm build`'s release/ctrl-dom into the checkout (../release.ts): never our
// TypeScript sources.
//
//   node downstream/base-ui/run.ts [--install] [--latest] [--preset smoke|interactions|all]
//        [--files a,b] [--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--no-build] [--no-report]
//
// Methodology (from ~/gh/vibedom/downstream/base-ui): pinned commit (manifest.json), unmodified
// upstream tests (refuses tracked local changes), upstream's own frozen lockfile + exact pnpm,
// fresh reports (old ones are deleted first), versions/commit recorded, every ctrl-dom mode compared
// against the jsdom baseline. See README.md.

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { buildRelease, describeRelease, installRelease } from "../release.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
// CTRL_DOM_SENTRY_REPORTER=1 (opt in, so a SENTRY_DSN in the shell never reports harness runs by
// accident): the published @ctrl/sentry-tests' runner and reporter (installed next to @ctrl/dom),
// sending to SENTRY_DSN / SENTRY_SPOTLIGHT.
const SENTRY_REPORTER = process.env.CTRL_DOM_SENTRY_REPORTER === "1";
// CTRL_DOM_SHARED_WORKERS=1: the ctrl-dom modes run with the ctrlDom() plugin's `sharedWorkers`
// (`isolate: false`, its setup file first and transformed by Vitest). An experiment: reports are
// labelled by hand, never tracked in downstream/baseline.json.
const SHARED_WORKERS = process.env.CTRL_DOM_SHARED_WORKERS === "1";
// CTRL_DOM_DOWNSTREAM_PROFILE=dir: a CPU profile of each ctrl-dom worker (ctrl-dom-environment.ts).
const PROFILE = process.env.CTRL_DOM_DOWNSTREAM_PROFILE !== undefined;
// Extra Vitest CLI arguments (space-separated), e.g. to profile workers:
// CTRL_DOM_VITEST_ARGS="--execArgv=--cpu-prof --execArgv=--cpu-prof-dir=/tmp/prof".
const EXTRA_VITEST_ARGS = process.env.CTRL_DOM_VITEST_ARGS?.split(" ").filter(Boolean) ?? [];
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8")) as {
  repository: string;
  branch: string;
  commit: string;
};

const MODES = ["jsdom", "ctrl-dom", "ctrl-dom-full"] as const;
type Mode = (typeof MODES)[number];

const PRESETS: Record<string, string[]> = {
  smoke: [
    "packages/react/src/button/Button.test.tsx",
    "packages/react/src/checkbox/root/CheckboxRoot.test.tsx",
    "packages/react/src/tabs/root/TabsRoot.test.tsx",
    "packages/react/src/select/root/SelectRoot.test.tsx",
    "packages/react/src/field/root/FieldRoot.test.tsx",
    "packages/react/src/form/Form.test.tsx",
  ],
  interactions: [
    "button",
    "checkbox",
    "radio",
    "switch",
    "tabs",
    "select",
    "menu",
    "dialog",
    "combobox",
    "field",
    "form",
    "number-field",
    "slider",
  ].map((dir) => `packages/react/src/${dir}/`),
  all: [],
};

const { values } = parseArgs({
  options: {
    checkout: { type: "string", default: join(here, "checkout") },
    preset: { type: "string", default: "smoke" },
    files: { type: "string" },
    modes: { type: "string", default: MODES.join(",") },
    workers: { type: "string", default: String(Math.max(2, Math.floor(availableParallelism() / 2))) },
    latest: { type: "boolean", default: false },
    install: { type: "boolean", default: false },
    // --no-build and --no-report (allowNegative): `--no-report` sets `report` to false.
    build: { type: "boolean", default: true },
    report: { type: "boolean", default: true },
    cold: { type: "boolean", default: false },
    triage: { type: "boolean", default: false },
    shims: { type: "string", default: "react,dom,user-event,jest-dom" },
    grep: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  allowNegative: true,
});

if (values.help) {
  console.log(
    "node downstream/base-ui/run.ts [--install] [--latest] [--preset smoke|interactions|all | --files a,b] " +
      "[--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--checkout PATH] [--cold] [--no-build] [--no-report] [--triage] [--shims react,dom,user-event,jest-dom] [--grep TEST_NAME_PATTERN]",
  );
  process.exit(0);
}

const checkout = resolve(values.checkout!);
const preset = values.files === undefined ? values.preset! : "custom";
if (values.files !== undefined)
  PRESETS.custom = values.files
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
const filters = PRESETS[preset];
if (filters === undefined) throw new Error(`Unknown preset ${preset}; use smoke, interactions, all or --files.`);
const modes = values.modes!.split(",").map((m) => m.trim()) as Mode[];
for (const mode of modes) if (!MODES.includes(mode)) throw new Error(`Unknown mode ${mode}; use ${MODES.join(", ")}`);
const workers = Number(values.workers);
if (!Number.isSafeInteger(workers) || workers < 1) throw new Error("--workers must be a positive integer");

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
  env: Record<string, string> = {},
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

async function checked(executable: string, argv: string[], cwd: string): Promise<void> {
  const result = await run(executable, argv, cwd);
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

if (!existsSync(join(checkout, ".git"))) {
  mkdirSync(dirname(checkout), { recursive: true });
  await checked("git", ["clone", "--no-checkout", "--depth", "1", manifest.repository, checkout], dirname(checkout));
  await checked(
    "git",
    ["fetch", "--depth", "1", manifest.repository, values.latest ? `refs/heads/${manifest.branch}` : manifest.commit],
    checkout,
  );
  await checked("git", ["checkout", "--detach", "FETCH_HEAD"], checkout);
} else {
  if (git(["status", "--porcelain", "--untracked-files=no"])) {
    throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
  }
  const head = git(["rev-parse", "HEAD"]);
  const target = values.latest ? null : manifest.commit;
  if (target === null || head !== target) {
    // Detached checkout of the fetched commit; branches/untracked files are left alone, no reset/clean.
    await checked(
      "git",
      ["fetch", "--depth", "1", manifest.repository, values.latest ? `refs/heads/${manifest.branch}` : manifest.commit],
      checkout,
    );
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
for (const file of PRESETS.custom ?? []) {
  const path = resolve(checkout, file);
  if (!existsSync(path) || !statSync(path).isFile())
    throw new Error(`Test file not found in upstream checkout: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Install upstream's own frozen dependencies with upstream's exact pnpm

const upstreamPackage = JSON.parse(readFileSync(join(checkout, "package.json"), "utf8"));
if (values.install) {
  // The checkout is its own pnpm workspace: run inside it. Lifecycle scripts are off; the
  // source tests need no build step.
  await checked(
    "npx",
    [
      "--yes",
      upstreamPackage.packageManager,
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--filter",
      "@base-ui/react...",
      "--filter",
      "@base-ui/utils...",
      "--filter",
      "@base-ui/monorepo",
      "--filter",
      "@base-ui/monorepo-tests",
    ],
    checkout,
  );
}
const vitestBin = join(checkout, "node_modules/vitest/vitest.mjs");
if (!existsSync(vitestBin)) throw new Error("Upstream dependencies are missing. Rerun with --install.");

function installedVersion(name: string, from = join(checkout, "packages/react")): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const pkg = join(dir, "node_modules", name, "package.json");
    if (existsSync(pkg)) return JSON.parse(readFileSync(pkg, "utf8")).version;
    if (dir === dirname(dir) || dir === dirname(checkout)) return null;
  }
}
function pnpmStoreVersion(name: string): string | null {
  const prefix = name.replace("/", "+") + "@";
  const hit = readdirSync(join(checkout, "node_modules/.pnpm")).find((d) => d.startsWith(prefix));
  return hit ? hit.slice(prefix.length).split("_")[0] : null;
}
const versions = Object.fromEntries(
  [
    "vitest",
    "vite",
    "react",
    "react-dom",
    "jsdom",
    "@testing-library/react",
    "@testing-library/dom",
    "@testing-library/user-event",
    "@testing-library/jest-dom",
    "@mui/internal-test-utils",
  ].map((name) => [name, installedVersion(name) ?? installedVersion(name, checkout) ?? pnpmStoreVersion(name)]),
);

// ---------------------------------------------------------------------------------------------
// 3. Install the published @ctrl/dom and generate the per-mode wrapper config (no upstream file
//    is edited)

const output = join(here, "output");
const results = join(here, "results");
// Generated files live in an untracked directory inside the checkout so Vitest's config loader
// resolves upstream's own `vitest`, `vite` and plugins (a config outside the checkout would pick
// up our workspace's Vitest), and the installed @ctrl/dom. It is removed after the run.
const harness = join(checkout, ".ctrl-dom-harness");
rmSync(harness, { recursive: true, force: true });
mkdirSync(harness, { recursive: true });

// The ctrl-dom modes run the published @ctrl/dom (../release.ts): `pnpm build`, then a copy in the
// checkout's node_modules whose React is the one @base-ui/react resolves. Configured as its README
// tells users: `ctrlDom()` for the whole stack, `ctrlDom({ testingLibrary: false })` for the DOM
// alone. CTRL_DOM_SENTRY_REPORTER (every mode) also installs the published @ctrl/sentry-tests.
const ctrlDomModes = modes.some((m) => m !== "jsdom");
const needsRelease = ctrlDomModes || SENTRY_REPORTER;
if (needsRelease) buildRelease(values.build!);
const installed = needsRelease
  ? installRelease(checkout, { from: [join(checkout, "packages/react"), checkout], sentryTests: SENTRY_REPORTER })
  : null;
const releaseInfo = needsRelease ? describeRelease() : null;

// Environment options, as a Base UI user would pass them to ctrlDom(): upstream's own url (its
// jsdom options), and a userAgent containing "jsdom". Base UI (and @mui/internal-test-utils)
// branch on `/jsdom/.test(navigator.userAgent)` to skip tests that need real layout and to install
// a headless requestAnimationFrame shim (test/setupVitest.ts). A UA containing "jsdom" makes
// @ctrl/dom exercise exactly the tests and branches the jsdom baseline exercises: no tests,
// assertions or skip conditions are edited, and the runner verifies identical discovered/skipped
// counts. It measures jsdom replacement, not a claim of layout-capable browser behaviour.
const USER_AGENT = "Mozilla/5.0 (darwin) ctrl-dom (jsdom-compatible headless)";
const ENVIRONMENT_OPTIONS = `url: 'http://localhost', userAgent: ${JSON.stringify(USER_AGENT)}`;

// --triage and CTRL_DOM_DOWNSTREAM_PROFILE need code around the environment's setup and teardown:
// ctrl-dom-environment.ts, which wraps the installed `@ctrl/dom/vitest-environment`. It is copied
// into the harness directory so its import resolves to the checkout's installed package. Runs
// without either use the plugin's own environment.
const WRAPPED = values.triage || PROFILE;
const WRAPPER = join(harness, "ctrl-dom-environment.ts");
if (ctrlDomModes && WRAPPED) copyFileSync(join(here, "ctrl-dom-environment.ts"), WRAPPER);

/** ctrlDom()'s own Testing Library aliases (packages/vitest-environment/src/plugin.ts), per --shims name. */
const SHIM_ALIASES: Record<string, { find: RegExp[]; replacement: string[]; probes: Array<[string, string]> }> = {
  react: {
    // @mui/internal-test-utils imports `@testing-library/react/pure.js` (see `pureJs` in writeHarness).
    find: [/^@testing-library\/react\/pure\.js$/, /^@testing-library\/react(\/.*)?$/],
    replacement: ["@ctrl/dom/react/pure", "@ctrl/dom/react$1"],
    probes: [
      ["@testing-library/react", "@ctrl/dom/react"],
      ["@testing-library/react/pure", "@ctrl/dom/react/pure"],
      ["@testing-library/react/pure.js", "@ctrl/dom/react/pure"],
    ],
  },
  dom: {
    find: [/^@testing-library\/dom$/],
    replacement: ["@ctrl/dom/testing-library"],
    probes: [["@testing-library/dom", "@ctrl/dom/testing-library"]],
  },
  "user-event": {
    find: [/^@testing-library\/user-event$/],
    replacement: ["@ctrl/dom/user-event"],
    probes: [["@testing-library/user-event", "@ctrl/dom/user-event"]],
  },
  // Not probed: the root calls a global `expect.extend` (test/setupVitest.ts imports /vitest anyway).
  "jest-dom": {
    find: [/^@testing-library\/jest-dom(\/.*)?$/],
    replacement: ["@ctrl/dom/jest-dom$1"],
    probes: [
      ["@testing-library/jest-dom/matchers", "@ctrl/dom/jest-dom/matchers"],
      ["@testing-library/jest-dom/vitest", "@ctrl/dom/jest-dom/vitest"],
    ],
  },
};
// --shims selects which Testing Library packages ctrl-dom-full substitutes (bisecting a failure to one
// of our packages); the default is all four.
const shimSet = new Set(values.shims!.split(",").map((s) => s.trim()));
for (const s of shimSet) if (!(s in SHIM_ALIASES)) throw new Error(`Unknown shim ${s}`);
const allShims = shimSet.size === Object.keys(SHIM_ALIASES).length;
const ACTIVE_SHIMS = [...shimSet].map((s) => SHIM_ALIASES[s]);
/** Stock Testing Library packages, which ctrl-dom-full must never load. */
const STOCK_TESTING_LIBRARY = /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\//;

function writeHarness(mode: Mode, modeOut: string): string {
  const probe = join(harness, `${mode}-probe.ts`);
  const shimChecks = mode === "ctrl-dom-full" ? ACTIVE_SHIMS.flatMap((s) => s.probes) : [];
  writeFileSync(
    probe,
    `// Generated by downstream/base-ui/run.ts: proves which DOM / testing library this worker uses.
import { appendFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
const mode = ${JSON.stringify(mode)};
const g = globalThis as any;
const receipt: Record<string, unknown> = { mode, pid: process.pid, userAgent: navigator.userAgent, documentConstructor: document.constructor.name, testPath: g.expect?.getState?.().testPath ?? null };
if (mode === 'jsdom') {
  if (g.__ctrlDomDownstream || !navigator.userAgent.includes('jsdom')) throw new Error('Wrong DOM environment for jsdom mode');
} else {
  // The installed package (not this workspace's sources) is what the checkout resolves, and the
  // environment and this test realm share its one DOM instance: @ctrl/dom resolves to a bridge
  // returning the modules the environment published (scripts/release.ts, writeBridges).
  receipt.domPackage = realpathSync(dirname(createRequire(import.meta.url).resolve('@ctrl/dom/package.json')));
  if (receipt.domPackage !== ${JSON.stringify(installed?.dom ?? null)}) throw new Error('@ctrl/dom does not resolve to the installed release: ' + receipt.domPackage);
  // The environment options reached the window (Base UI's headless branches depend on the UA).
  if (navigator.userAgent !== ${JSON.stringify(USER_AGENT)}) throw new Error('ctrl-dom environment options did not apply: userAgent ' + navigator.userAgent);
  const dom = await import('@ctrl/dom');
  receipt.singleDomInstance = g[Symbol.for('ctrl-dom.dom.modules')] !== undefined && document instanceof dom.Document && g.Node === dom.Node && g.window === g;
  if (!receipt.singleDomInstance) throw new Error('ctrl-dom mode is not running on a single @ctrl/dom instance (environment vs test realm)');
${
  WRAPPED
    ? `  // --triage / profiling: ctrl-dom-environment.ts created this window around the stock environment.
  if (g.__ctrlDomDownstream?.document !== document) throw new Error('ctrl-dom mode is not running on the window created by ctrl-dom-environment.ts');
  receipt.triage = g.__ctrlDomDownstream.triageAdded;`
    : `  if (g.__ctrlDomDownstream) throw new Error('ctrl-dom-environment.ts is loaded, but this run uses the ctrlDom() environment');`
}
}
if (mode === 'ctrl-dom-full') {
  const checks: Record<string, boolean> = {};
${shimChecks
  .map(
    ([spec, ours]) =>
      `  checks[${JSON.stringify(spec)}] = (await import(${JSON.stringify(spec)})) === (await import(${JSON.stringify(ours)}));`,
  )
  .join("\n")}
  receipt.shims = checks;
  if (Object.values(checks).some((ok) => !ok)) throw new Error('Testing Library aliases did not apply: ' + JSON.stringify(checks));
}
appendFileSync(${JSON.stringify(join(modeOut, "environments.jsonl"))}, JSON.stringify(receipt) + '\\n');
`,
  );

  const ctrlDom = mode !== "jsdom";
  const full = mode === "ctrl-dom-full";
  // ctrl-dom-full with every shim is plain `ctrlDom()`. A --shims subset keeps the whole stack's
  // environment options (compile cache) and aliases only the named packages.
  const plugin = full && allShims;
  // CTRL_DOM_SHARED_WORKERS: ctrlDom({ sharedWorkers: true }). The plugin refuses the option
  // without its Testing Library, so ctrl-dom and a --shims subset set it up by hand below.
  const sharedByHand = ctrlDom && SHARED_WORKERS && !plugin;
  const options = [
    ...(plugin ? [] : ["testingLibrary: false"]),
    ...(full && !allShims ? ["compileCache: true"] : []),
    ENVIRONMENT_OPTIONS,
    ...(plugin && SHARED_WORKERS ? ["sharedWorkers: true"] : []),
  ].join(", ");
  const resolutions = join(modeOut, "resolutions.jsonl");
  const config = join(harness, `${mode}.config.mts`);
  writeFileSync(
    config,
    `// Generated by downstream/base-ui/run.ts for mode ${mode}. Wraps upstream's configs unmodified.
import { appendFileSync } from 'node:fs';
import { mergeConfig } from 'vitest/config';
${ctrlDom ? "import { ctrlDom } from '@ctrl/dom/vitest';" : ""}
import upstreamRoot from '../vitest.config.mts';
import upstreamProject from '../packages/react/vitest.config.mts';

const seen = new Set<string>();
// Records how react / react-dom / vitest / Testing Library / @ctrl/dom imports resolve, so the
// report can prove there is exactly one React, where every @testing-library/* import went, and that
// nothing loads from this workspace instead of the installed package. Runs after Vite's aliases:
// ctrlDom()'s rewrites arrive here as @ctrl/dom/* specifiers. Vitest's on-disk module cache skips
// resolution for cached modules, so --cold records every import.
const receipts = {
  name: 'ctrl-dom-downstream-resolution-receipts',
  enforce: 'pre' as const,
  async resolveId(source: string, importer: string | undefined, options: any) {
    if (!/^(react|react-dom|vitest|@testing-library\\/[a-z-]+|@ctrl\\/(dom|sentry-tests))(\\/|$)/.test(source)) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    const line = JSON.stringify({ source, importer: importer?.replace(${JSON.stringify(checkout + "/")}, ''), id: resolved?.id?.split('?')[0] ?? null, external: resolved?.external ?? null });
    if (!seen.has(line)) { seen.add(line); appendFileSync(${JSON.stringify(resolutions)}, line + '\\n'); }
    return resolved;
  },
};
const project = mergeConfig(upstreamProject, {
  root: ${JSON.stringify(join(checkout, "packages/react"))},
  plugins: [${ctrlDom ? `ctrlDom({ ${options} }), ` : ""}receipts],
  resolve: {
    ${full && !allShims ? `alias: [${ACTIVE_SHIMS.flatMap((s) => s.find.map((find, i) => `{ find: ${find.toString()}, replacement: ${JSON.stringify(s.replacement[i])} }`)).join(", ")}],` : ""}
    // Exactly one React (and one Vitest).
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'vitest'],
  },
  server: { fs: { allow: [${JSON.stringify(checkout)}] } },
  test: {
    name: '@base-ui/react',
    ${
      ctrlDom
        ? `// Upstream names jsdom, which ctrlDom() leaves alone: the name it answers for (or, for --triage
    // and profiling, the wrapper around it).
    environment: ${WRAPPED ? JSON.stringify(WRAPPER) : "'ctrl-dom'"},`
        : ""
    }
    ${ctrlDom && values.triage ? `environmentOptions: { 'ctrl-dom-downstream': { triage: true } },` : ""}
    ${
      full
        ? `server: { deps: {
      // @mui/internal-test-utils imports @testing-library/react|user-event itself: inline it so those
      // imports go through the aliases (externalized, Node would load the stock copies next to it).
      // With a --shims subset the stock packages left in place are inlined too, so they bind to the
      // chosen @testing-library/dom.
      inline: [/@mui\\/internal-test-utils/${allShims ? "" : ", /@testing-library\\/(react|user-event|jest-dom)/"}],
    } },`
        : ""
    }
  },
});
project.test.setupFiles = [${JSON.stringify(probe)}, ...(project.test.setupFiles ?? [])];${
      sharedByHand
        ? `
// CTRL_DOM_SHARED_WORKERS with stock Testing Library: what ctrlDom({ sharedWorkers: true }) sets up
// (packages/vitest-environment/src/plugin.ts), by hand, since the plugin refuses the option without
// its Testing Library (stock @testing-library/react registers its auto cleanup for a worker's
// first file only). Base UI does not rely on that: test/setupVitest.ts calls
// @mui/internal-test-utils' setupVitest(), which registers cleanup for every file.
project.test.isolate = false;
project.test.setupFiles.unshift('@ctrl/dom/vitest-environment/shared-workers');
project.test.server = { ...project.test.server, deps: { ...project.test.server?.deps, inline: [...(project.test.server?.deps?.inline ?? []), /\\/@ctrl\\/dom\\/dist\\/vitest-environment\\/shared-workers\\.js$/] } };
if ((project.test.sequence?.hooks ?? 'stack') !== 'stack') project.test.env = { ...project.test.env, CTRL_DOM_SHARED_WORKERS_END: '0' };`
        : ""
    }${SENTRY_REPORTER ? `\nproject.test.runner = '@ctrl/sentry-tests/vitest-runner';` : ""}

export default {
  ...upstreamRoot,
  root: ${JSON.stringify(checkout)},
  test: { ...upstreamRoot.test, projects: [project] },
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
  triage?: string[];
  reactIds?: string[];
  shimHits?: Record<string, number>;
  stockTestingLibrary?: string[];
  /** Resolutions that landed in this workspace (our sources) instead of the installed package. */
  workspaceLoads?: string[];
}

function componentOf(file: string): string {
  const m = /packages\/react\/src\/([^/]+)\//.exec(file);
  if (m) return m[1];
  return file.includes("packages/react/test/") ? "(test utils)" : "(other)";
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
      const status = t.status === "pending" || t.status === "todo" ? "skipped" : t.status;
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

const runs: ModeRun[] = [];
mkdirSync(output, { recursive: true });

try {
  for (const mode of modes) {
    const modeOut = join(output, mode);
    // Stale reports must never masquerade as passes.
    rmSync(modeOut, { recursive: true, force: true });
    mkdirSync(modeOut, { recursive: true });
    const config = writeHarness(mode, modeOut);
    const jsonPath = join(modeOut, "report.json");
    const logPath = join(modeOut, "vitest.log");
    const vitestArgs = [
      vitestBin,
      "run",
      "--config",
      config,
      "--project",
      "@base-ui/react",
      ...filters,
      ...(values.grep ? ["--testNamePattern", values.grep] : []),
      "--maxWorkers",
      String(workers),
      // Vitest 5 caches transformed modules on disk. Transforms embed resolved import ids, and
      // the modes resolve @testing-library/* differently, so every mode gets its own cache
      // (--cold disables it: slower, but every resolveId receipt is recorded).
      ...(values.cold
        ? ["--no-fsModuleCache"]
        : ["--fsModuleCachePath", join(checkout, "node_modules/.vitest-cache-ctrl-dom", mode)]),
      "--reporter",
      "default",
      ...(SENTRY_REPORTER ? ["--reporter", "@ctrl/sentry-tests/vitest"] : []),
      "--reporter",
      "json",
      "--outputFile",
      jsonPath,
      ...EXTRA_VITEST_ARGS,
    ];
    console.log(`\n=== Base UI ${preset}: ${mode} (unmodified upstream tests, ${workers} workers) ===`);
    const start = performance.now();
    // /usr/bin/time -l (macOS) reports the peak RSS of vitest and the workers it reaps.
    const timed = existsSync("/usr/bin/time") && process.platform === "darwin";
    const result = await run(
      timed ? "/usr/bin/time" : process.execPath,
      timed ? ["-l", process.execPath, ...vitestArgs] : vitestArgs,
      checkout,
      logPath,
      { VITEST_ENV: "jsdom", TZ: "UTC", FORCE_COLOR: "0" },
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
          message: String(f.message ?? "")
            .split("\n")
            .slice(0, 6)
            .join("\n"),
        }));
    }
    const receiptsPath = join(modeOut, "environments.jsonl");
    if (existsSync(receiptsPath)) {
      const receipts = readFileSync(receiptsPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      r.receipts = receipts.length;
      r.triage = [...new Set(receipts.flatMap((x) => x.triage ?? []))] as string[];
    } else r.receipts = 0;
    const resPath = join(modeOut, "resolutions.jsonl");
    if (existsSync(resPath)) {
      const res = readFileSync(resPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      r.reactIds = [...new Set(res.filter((x) => x.source === "react" && x.id).map((x) => x.id as string))];
      // Which @ctrl/dom files @mui/internal-test-utils' Testing Library imports reached (--cold).
      const hits: Record<string, number> = {};
      for (const x of res) {
        if (installed && x.id?.startsWith(installed.dom + "/") && (x.importer ?? "").includes("internal-test-utils")) {
          const k = relative(installed.dom, x.id);
          hits[k] = (hits[k] ?? 0) + 1;
        }
      }
      r.shimHits = hits;
      // In ctrl-dom-full no import may load a stock Testing Library package: the aliases send them
      // all to @ctrl/dom.
      r.stockTestingLibrary = [
        ...new Set(
          res.filter((x) => STOCK_TESTING_LIBRARY.test(x.id ?? "")).map((x) => `${x.source} <- ${x.importer}`),
        ),
      ];
      // Nothing may come from this workspace (our TypeScript sources): only from the checkout.
      r.workspaceLoads = [
        ...new Set(
          res
            .filter((x) => x.id?.startsWith(repo) && !x.id.startsWith(checkout + "/"))
            .map((x) => `${x.source} -> ${x.id}`),
        ),
      ];
    }
    runs.push(r);
    writeFileSync(
      join(modeOut, "summary.json"),
      JSON.stringify({ ...r, assertions: undefined, commit, preset, filters, versions }, null, 2) + "\n",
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
  if (/^(AssertionError|Error): expected/.test(line) || line.length > 160) line = line.slice(0, 160);
  return line
    .replace(/\b\d+(\.\d+)?(px|ms)?\b/g, "N")
    .replace(/"[^"]{40,}"/g, '"…"')
    .replace(/'[^']{40,}'/g, "'…'");
}

const guardFailures: string[] = [];
for (const r of runs) {
  if ((r.reactIds?.length ?? 0) > 1)
    guardFailures.push(`${r.mode}: ${r.reactIds!.length} React module ids (${r.reactIds!.join(", ")})`);
  if (r.workspaceLoads?.length)
    guardFailures.push(`${r.mode}: loaded from this workspace: ${r.workspaceLoads.join(", ")}`);
  if (r.mode === "ctrl-dom-full" && allShims && r.stockTestingLibrary?.length)
    guardFailures.push(`ctrl-dom-full: stock Testing Library imported: ${r.stockTestingLibrary.join(", ")}`);
  if ((r.files ?? 0) > 0 && r.receipts === 0)
    guardFailures.push(`${r.mode}: no environment receipts (probe never ran)`);
}

const ctrlDomSetup = [
  "ctrl-dom: `ctrlDom({ testingLibrary: false, url, userAgent })`",
  `ctrl-dom-full: ${allShims ? "`ctrlDom({ url, userAgent })`" : `\`ctrlDom({ testingLibrary: false, compileCache: true, url, userAgent })\` + aliases for ${[...shimSet].map((x) => `@testing-library/${x}`).join(", ")}`}`,
  ...(SHARED_WORKERS ? ["`sharedWorkers`"] : []),
  ...(WRAPPED ? ["environment wrapped by `ctrl-dom-environment.ts`"] : []),
].join("; ");

const date = new Date().toLocaleDateString("sv-SE");
const triage = values.triage;
const reportPath = join(results, `${date}-${preset}${triage ? "-triage" : ""}.md`);
if (values.report) {
  mkdirSync(results, { recursive: true });
  rmSync(reportPath, { force: true });
  const baseline = runs.find((r) => r.mode === "jsdom")?.assertions;
  const mib = (b: number | null): string => (b ? `${(b / 2 ** 20).toFixed(0)} MiB` : "n/a");
  const md: string[] = [];
  md.push(`# Base UI downstream: \`${preset}\` (${date})`, "");
  if (triage) {
    md.push(
      "> **TRIAGE MODE (`--triage`)**: the ctrl-dom environment applied the triage shims in `ctrl-dom-environment.ts` (workarounds for blockers already filed in TRIAGE.md) to look past them. These are not compatibility results.",
      "",
    );
  }
  md.push(
    `- upstream: ${manifest.repository.replace(/\.git$/, "")} @ \`${commit}\` (${commitInfo[0]}) — ${commitInfo[1]}`,
    `- pinned: \`${manifest.commit}\`${commit === manifest.commit ? "" : " (**--latest: differs from pin**)"}`,
    `- filters: ${filters.length ? filters.map((f) => `\`${f}\``).join(", ") : "(entire @base-ui/react project)"}`,
    `- node ${process.version}, workers ${workers}, upstream versions: ${Object.entries(versions)
      .map(([k, v]) => `${k}@${v}`)
      .join(", ")}`,
    `- @ctrl/dom: the published package, installed in the checkout (${releaseInfo ?? "not used"}); ${ctrlDomSetup}`,
    `- ctrl-dom modes run with userAgent containing "jsdom" (same headless branches as the baseline; see README).`,
    `- guards: ${guardFailures.length ? "**FAILED** — " + guardFailures.join("; ") : "one React id per mode, the installed @ctrl/dom with a single instance (probe), nothing loaded from this workspace, ctrl-dom-full loads no stock Testing Library — all OK"}${values.cold ? "" : " (resolutions recorded on module cache misses only; --cold records all)"}`,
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
    if (r.triage?.length) notes.push(`triage shims patched: ${r.triage.join(", ")}`);
    if (r.reactIds?.length) notes.push(r.reactIds.length === 1 ? "1 React" : `**${r.reactIds.length} React ids**`);
    if (r.mode === "ctrl-dom-full" && values.cold)
      notes.push(`shim files imported by internal-test-utils: ${Object.keys(r.shimHits ?? {}).length}`);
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
      for (const e of r.suiteErrors) md.push(`- \`${e.file}\`: ${signature(e.message)}`);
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
          `| ${e.count} | ${sig.replace(/\|/g, "\\|").replace(/`/g, "'")} | ${[...e.components].join(", ")} | \`${e.example.replace(/\|/g, "\\|")}\` |`,
        );
      }
      md.push("");
    } else md.push("No failing tests.", "");
  }
  md.push("Raw Vitest JSON and logs: `downstream/base-ui/output/<mode>/` (gitignored).", "");
  writeFileSync(reportPath, md.join("\n"));
  console.log(`\nReport: ${relative(repo, reportPath)}`);
}

if (guardFailures.length) console.error(`\nGuard failures:\n- ${guardFailures.join("\n- ")}`);

// Exit non-zero when a run produced no report, a guard failed (including an environment that
// could not be verified), the jsdom baseline failed, or the discovered test set differs from jsdom
// (assertion failures alone are expected for ctrl-dom modes).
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
