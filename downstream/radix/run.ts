#!/usr/bin/env node
// Radix Primitives downstream suite: run the unmodified upstream `radix-ui/primitives` Vitest
// `unit` project on
//   jsdom     upstream baseline, unchanged (Vitest 4 + jsdom 29)
//   ctrl-dom   the published @ctrl/dom with `ctrlDom({ testingLibrary: false })`: only the DOM
//             environment swapped (stock Testing Library from upstream's lockfile)
//   ctrl-dom-full  the published @ctrl/dom with `ctrlDom()`: its Testing Library packages aliased
//             over @testing-library/{react,dom,user-event,jest-dom}
// Both install `pnpm build`'s release/ctrl-dom into the checkout (../release.ts): never our
// TypeScript sources.
//
//   node downstream/radix/run.ts [--install] [--latest] [--preset smoke|interactions|all]
//        [--files a,b] [--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--no-build] [--no-report]
//
// Structure copied from downstream/base-ui/run.ts (kept independent so the Base UI runner can stay
// stable): pinned commit (manifest.json), unmodified upstream tests (refuses tracked local
// changes), upstream's own frozen lockfile + exact pnpm, fresh reports (old ones are deleted
// first), versions/commit recorded, every ctrl-dom mode compared against the jsdom baseline.
// Differences from Base UI are documented in README.md (no environment adapter, default
// userAgent, retry forced to 0).

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
  project: string;
};

const MODES = ["jsdom", "ctrl-dom", "ctrl-dom-full"] as const;
type Mode = (typeof MODES)[number];

const PRESETS: Record<string, string[]> = {
  smoke: ["checkbox", "dialog", "tabs", "select", "form", "dropdown-menu"].map((dir) => `packages/react/${dir}/`),
  interactions: [
    "accordion",
    "alert-dialog",
    "checkbox",
    "context-menu",
    "dialog",
    "dismissable-layer",
    "dropdown-menu",
    "focus-scope",
    "form",
    "hover-card",
    "menubar",
    "navigation-menu",
    "one-time-password-field",
    "password-toggle-field",
    "popover",
    "radio-group",
    "select",
    "slider",
    "switch",
    "tabs",
    "toast",
    "toggle-group",
    "toolbar",
    "tooltip",
  ].map((dir) => `packages/react/${dir}/`),
  all: [],
};

const { values } = parseArgs({
  options: {
    checkout: { type: "string", default: join(here, "checkout") },
    preset: { type: "string", default: "smoke" },
    files: { type: "string" },
    modes: { type: "string", default: MODES.join(",") },
    // Fixed default (not core-count based) so every mode, and every suite on a shared machine,
    // runs with the same worker count.
    workers: { type: "string", default: String(Math.min(4, availableParallelism())) },
    rounds: { type: "string", default: "1" },
    latest: { type: "boolean", default: false },
    install: { type: "boolean", default: false },
    build: { type: "boolean", default: true },
    // `--no-report`. Declared as `report`: with allowNegative, parseArgs reads `--no-report` as
    // report=false and never sets an option named "no-report".
    report: { type: "boolean", default: true },
    "upstream-retry": { type: "boolean", default: false },
    shims: { type: "string", default: "react,dom,user-event,jest-dom" },
    grep: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  allowNegative: true,
});

if (values.help) {
  console.log(
    "node downstream/radix/run.ts [--install] [--latest] [--preset smoke|interactions|all | --files a,b] " +
      "[--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--rounds N] [--checkout PATH] [--no-build] [--no-report] [--upstream-retry] " +
      "[--shims react,dom,user-event,jest-dom] [--grep TEST_NAME_PATTERN]",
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
const rounds = Number(values.rounds);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("--rounds must be a positive integer");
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
// 1. Mirror upstream at the pinned commit (or upstream main with --latest)

const ref = values.latest ? `refs/heads/${manifest.branch}` : manifest.commit;
if (!existsSync(join(checkout, ".git"))) {
  mkdirSync(dirname(checkout), { recursive: true });
  await checked("git", ["clone", "--no-checkout", "--depth", "1", manifest.repository, checkout], dirname(checkout));
  await checked("git", ["fetch", "--depth", "1", manifest.repository, ref], checkout);
  await checked("git", ["checkout", "--detach", "FETCH_HEAD"], checkout);
} else {
  if (git(["status", "--porcelain", "--untracked-files=no"])) {
    throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
  }
  if (values.latest || git(["rev-parse", "HEAD"]) !== manifest.commit) {
    // Detached checkout of the fetched commit; branches/untracked files are left alone, no reset/clean.
    await checked("git", ["fetch", "--depth", "1", manifest.repository, ref], checkout);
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
  if (!existsSync(path)) throw new Error(`Test path not found in upstream checkout: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Install upstream's own frozen dependencies with upstream's exact pnpm

const upstreamPackage = JSON.parse(readFileSync(join(checkout, "package.json"), "utf8"));
if (values.install) {
  // The checkout is its own pnpm workspace: run inside it. Lifecycle scripts are off (the
  // packages' `main` points at `src/index.ts`, so tests need no build). apps/* (Storybook, a
  // Next.js SSR app) are not needed by the unit project and are skipped.
  await checked(
    "npx",
    [
      "--yes",
      upstreamPackage.packageManager,
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--filter",
      "primitives",
      "--filter",
      "./packages/**",
      "--filter",
      "./internal/**",
    ],
    checkout,
  );
}
const vitestBin = join(checkout, "node_modules/vitest/vitest.mjs");
if (!existsSync(vitestBin)) throw new Error("Upstream dependencies are missing. Rerun with --install.");

function installedVersion(name: string): string | null {
  const pkg = join(checkout, "node_modules", name, "package.json");
  return existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")).version : null;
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
    "vitest-axe",
    "axe-core",
  ].map((name) => [name, installedVersion(name) ?? pnpmStoreVersion(name)]),
);

// ---------------------------------------------------------------------------------------------
// 3. Generate the per-mode wrapper config (no upstream file is edited)

const output = join(here, "output");
const results = join(here, "results");
// Generated files live in an untracked directory inside the checkout so Vitest's config loader
// resolves upstream's own `vitest` and `vite` and the installed `@ctrl/dom` (a config outside the
// checkout would pick up our workspace's Vitest 5 and sources). It is removed after the run.
const harness = join(checkout, ".ctrl-dom-harness");
rmSync(harness, { recursive: true, force: true });
mkdirSync(harness, { recursive: true });

// The ctrl-dom modes run the published @ctrl/dom (../release.ts): `pnpm build`, then a copy in the
// checkout's node_modules linked to the checkout's own react, react-dom and vitest (devDependencies
// of the workspace root, which every package under packages/ resolves). Configured as its README
// tells users: `ctrlDom()` for the whole stack, `ctrlDom({ testingLibrary: false })` for the DOM
// alone. Upstream runs Vitest 4.1, below the package's `vitest >=5` peer range: the environment
// contract and `configureVitest` are the same there, apart from one renamed hook the generated
// config adapts (`vitest4` below).
const ctrlDomModes = modes.some((m) => m !== "jsdom");
if (ctrlDomModes) buildRelease(values.build!);
const installed = ctrlDomModes ? installRelease(checkout, { from: [checkout] }) : null;
const releaseInfo = ctrlDomModes ? describeRelease() : null;

/** ctrlDom()'s own Testing Library aliases (packages/vitest-environment/src/plugin.ts), per --shims name. */
const SHIM_ALIASES: Record<string, { find: RegExp; replacement: string; probes: Array<[string, string]> }> = {
  // dont-cleanup-after-each is not probed: importing it turns the automatic cleanup off.
  react: {
    find: /^@testing-library\/react(\/.*)?$/,
    replacement: "@ctrl/dom/react$1",
    probes: [
      ["@testing-library/react", "@ctrl/dom/react"],
      ["@testing-library/react/pure", "@ctrl/dom/react/pure"],
    ],
  },
  dom: {
    find: /^@testing-library\/dom$/,
    replacement: "@ctrl/dom/testing-library",
    probes: [["@testing-library/dom", "@ctrl/dom/testing-library"]],
  },
  "user-event": {
    find: /^@testing-library\/user-event$/,
    replacement: "@ctrl/dom/user-event",
    probes: [["@testing-library/user-event", "@ctrl/dom/user-event"]],
  },
  // The root is not probed: it calls a global `expect.extend` (Radix has no `globals: true`).
  "jest-dom": {
    find: /^@testing-library\/jest-dom(\/.*)?$/,
    replacement: "@ctrl/dom/jest-dom$1",
    probes: [
      ["@testing-library/jest-dom/matchers", "@ctrl/dom/jest-dom/matchers"],
      ["@testing-library/jest-dom/vitest", "@ctrl/dom/jest-dom/vitest"],
    ],
  },
};
// --shims selects which Testing Library packages ctrl-dom-full substitutes (bisecting a failure to
// one of our packages); the default is all four, which is plain `ctrlDom()`.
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
    `// Generated by downstream/radix/run.ts: proves which DOM / testing library this worker uses.
import { appendFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
const mode = ${JSON.stringify(mode)};
const g = globalThis as any;
const receipt: Record<string, unknown> = { mode, userAgent: navigator.userAgent, documentConstructor: document.constructor.name, testPath: g.expect?.getState?.().testPath ?? null };
if (mode === 'jsdom') {
  if (!navigator.userAgent.includes('jsdom')) throw new Error('Wrong DOM environment for jsdom mode');
} else {
  // The installed package (not this workspace's sources) is what the checkout resolves, and the
  // environment and this test realm share its one DOM instance.
  receipt.domPackage = realpathSync(dirname(createRequire(import.meta.url).resolve('@ctrl/dom/package.json')));
  if (receipt.domPackage !== ${JSON.stringify(installed?.dom ?? null)}) throw new Error('@ctrl/dom does not resolve to the installed release: ' + receipt.domPackage);
  const dom = await import('@ctrl/dom');
  receipt.singleDomInstance = document instanceof dom.Document && g.Node === dom.Node && g.window === g;
  if (!receipt.singleDomInstance) throw new Error('ctrl-dom mode is not running on a single @ctrl/dom instance (environment vs test realm)');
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
  const plugin = !ctrlDom
    ? ""
    : full && allShims
      ? "ctrlDom()"
      : full
        ? "ctrlDom({ testingLibrary: false, compileCache: true })"
        : "ctrlDom({ testingLibrary: false })";
  const resolutions = join(modeOut, "resolutions.jsonl");
  const config = join(harness, `${mode}.config.mts`);
  writeFileSync(
    config,
    `// Generated by downstream/radix/run.ts for mode ${mode}. Wraps upstream's config unmodified.
import { appendFileSync } from 'node:fs';
import { mergeConfig${ctrlDom ? ", type Plugin" : ""} } from 'vitest/config';
${ctrlDom ? "import { ctrlDom } from '@ctrl/dom/vitest';" : ""}
import upstream from '../vitest.config.mts';
${
  ctrlDom
    ? `
// Upstream pins Vitest 4.1, below @ctrl/dom's \`vitest >=5\` peer range, and Vitest 4 hands
// configureVitest the transform cache's key hook as \`experimental_defineCacheKeyGenerator\`, which
// Vitest 5 renamed to the \`defineCacheKeyGenerator\` ctrlDom() calls: without this the run stops
// at startup ("t is not a function"). The plugin's only adaptation, a no-op on Vitest 5.
// TODO(vitest-environment): accept the Vitest 4 name in plugin.ts, or keep the peer range and
// drop this once the pin is on Vitest 5.
const vitest4 = (plugin: Plugin): Plugin => {
  const configureVitest = plugin.configureVitest as (context: any) => unknown;
  plugin.configureVitest = (context: any) =>
    configureVitest({ ...context, defineCacheKeyGenerator: context.defineCacheKeyGenerator ?? context.experimental_defineCacheKeyGenerator });
  return plugin;
};
`
    : ""
}
const seen = new Set<string>();
// Records how react / react-dom / vitest / Testing Library / @ctrl/dom imports resolve, so the
// report can prove there is exactly one React, where every @testing-library/* import went, and that
// nothing loads from this workspace instead of the installed package. Runs after Vite's aliases:
// ctrlDom()'s rewrites arrive here as @ctrl/dom/* specifiers.
const receipts = {
  name: 'ctrl-dom-downstream-resolution-receipts',
  enforce: 'pre' as const,
  async resolveId(source: string, importer: string | undefined, options: any) {
    if (!/^(react|react-dom|vitest|@testing-library\\/[a-z-]+|@ctrl\\/dom)(\\/|$)/.test(source)) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    const line = JSON.stringify({ source, importer: importer?.replace(${JSON.stringify(checkout + "/")}, ''), id: resolved?.id?.split('?')[0] ?? null, external: resolved?.external ?? null });
    if (!seen.has(line)) { seen.add(line); appendFileSync(${JSON.stringify(resolutions)}, line + '\\n'); }
    return resolved;
  },
};

const unit = (upstream as any).test.projects.find((p: any) => p?.test?.name === ${JSON.stringify(manifest.project)});
if (!unit) throw new Error('upstream vitest.config.mts has no ${manifest.project} project');

const project = mergeConfig(unit, {
  root: ${JSON.stringify(checkout)},
  plugins: [${ctrlDom ? `vitest4(${plugin}), ` : ""}receipts],
  ${full && !allShims ? `resolve: { alias: [${ACTIVE_SHIMS.map((s) => `{ find: ${s.find.toString()}, replacement: ${JSON.stringify(s.replacement)} }`).join(", ")}] },` : ""}
  test: {
    // Upstream names jsdom, which ctrlDom() leaves alone: the name it answers for.
    ${ctrlDom ? `environment: 'ctrl-dom',` : ""}
    ${
      full && !allShims
        ? `server: { deps: {
      // With a --shims subset, the stock packages left in place are inlined so their imports of
      // the substituted @testing-library/* go through the aliases above (externalized, Node would
      // load the stock copies next to them).
      inline: [/@testing-library\\/(react|user-event|jest-dom|dom)\\//],
    } },`
        : ""
    }
  },
});
${values["upstream-retry"] ? "" : "// Upstream sets retry: 1, which would hide intermittent failures on either engine.\nproject.test.retry = 0;"}
project.test.setupFiles = [${JSON.stringify(probe)}, ...(project.test.setupFiles ?? [])];

export default {
  ...upstream,
  root: ${JSON.stringify(checkout)},
  test: { ...(upstream as any).test, projects: [project] },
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
  userAgents?: string[];
  reactIds?: string[];
  stockTestingLibrary?: string[];
  /** Resolutions that landed in this workspace (our sources) instead of the installed package. */
  workspaceLoads?: string[];
  wallSamples?: number[];
  rssSamples?: number[];
  /** Tests whose status differed between rounds (intermittent on this engine). */
  unstable?: string[];
}

function componentOf(file: string): string {
  const m = /packages\/(?:react|core)\/([^/]+)\//.exec(file);
  return m ? m[1] : "(other)";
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

// --rounds N interleaves the modes (jsdom, ctrl-dom, ctrl-dom-full, jsdom, …) so load from other
// processes on a shared machine hits every mode alike; wall/RSS are reported as medians and the
// counts/failures come from the last round (tests that flip between rounds are listed).
try {
  for (let round = 1; round <= rounds; round++)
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
        manifest.project,
        ...filters,
        ...(values.grep ? ["--testNamePattern", values.grep] : []),
        "--maxWorkers",
        String(workers),
        "--reporter",
        "default",
        "--reporter",
        "json",
        "--outputFile",
        jsonPath,
      ];
      console.log(
        `\n=== Radix ${preset}: ${mode}, round ${round}/${rounds} (unmodified upstream tests, ${workers} workers) ===`,
      );
      const start = performance.now();
      // /usr/bin/time -l (macOS) reports the peak RSS of vitest and the workers it reaps.
      // process.execPath (not the checkout's .nvmrc Node 24): @ctrl/dom runs on Node 26.
      const timed = existsSync("/usr/bin/time") && process.platform === "darwin";
      const result = await run(
        timed ? "/usr/bin/time" : process.execPath,
        timed ? ["-l", process.execPath, ...vitestArgs] : vitestArgs,
        checkout,
        logPath,
        { TZ: "UTC", FORCE_COLOR: "0" },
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
        r.userAgents = [...new Set(receipts.map((x) => x.userAgent as string))];
      } else r.receipts = 0;
      const resPath = join(modeOut, "resolutions.jsonl");
      if (existsSync(resPath)) {
        const res = readFileSync(resPath, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        r.reactIds = [...new Set(res.filter((x) => x.source === "react" && x.id).map((x) => x.id as string))];
        // In ctrl-dom-full no import may load a stock Testing Library package: ctrlDom()'s aliases
        // send them all to @ctrl/dom.
        r.stockTestingLibrary = [
          ...new Set(
            res.filter((x) => STOCK_TESTING_LIBRARY.test(x.id ?? "")).map((x) => `${x.source} <- ${x.importer}`),
          ),
        ];
        // Nothing may come from this workspace (our TypeScript sources): only from the checkout.
        r.workspaceLoads = [
          ...new Set(
            res
              .filter((x) => x.id?.startsWith(repo + "/") && !x.id.startsWith(checkout + "/"))
              .map((x) => `${x.source} -> ${x.id}`),
          ),
        ];
      }
      const previous = runs.find((x) => x.mode === mode);
      r.wallSamples = [...(previous?.wallSamples ?? []), wallMs];
      r.rssSamples = [...(previous?.rssSamples ?? []), ...(r.peakRssBytes ? [r.peakRssBytes] : [])];
      r.unstable = [...(previous?.unstable ?? [])];
      if (previous?.assertions && r.assertions) {
        for (const [key, a] of r.assertions) {
          const before = previous.assertions.get(key)?.status;
          if (before !== undefined && before !== a.status && !r.unstable.includes(key)) r.unstable.push(key);
        }
      }
      if (previous) runs.splice(runs.indexOf(previous), 1, r);
      else runs.push(r);
      writeFileSync(
        join(modeOut, "summary.json"),
        JSON.stringify({ ...r, assertions: undefined, round, rounds, commit, preset, filters, versions }, null, 2) +
          "\n",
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
  if (/^(AssertionError|Error): expected/.test(line) || line.length > 160) line = line.slice(0, 160);
  return line
    .replace(/\b\d+(\.\d+)?(px|ms)?\b/g, "N")
    .replace(/"[^"]{40,}"/g, '"…"')
    .replace(/'[^']{40,}'/g, "'…'");
}

const guardFailures: string[] = [];
for (const r of runs) {
  if ((r.reactIds?.length ?? 0) > 1) guardFailures.push(`${r.mode}: ${r.reactIds!.length} React module ids`);
  if (r.workspaceLoads?.length)
    guardFailures.push(`${r.mode}: loaded from this workspace: ${r.workspaceLoads.join(", ")}`);
  if (r.mode === "ctrl-dom-full" && allShims && r.stockTestingLibrary?.length) {
    guardFailures.push(`ctrl-dom-full: stock Testing Library imported: ${r.stockTestingLibrary.join(", ")}`);
  }
  if ((r.files ?? 0) > 0 && r.receipts === 0)
    guardFailures.push(`${r.mode}: no environment receipts (probe never ran)`);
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
  md.push(`# Radix Primitives downstream: \`${preset}\` (${date})`, "");
  md.push(
    `- upstream: ${manifest.repository.replace(/\.git$/, "")} @ \`${commit}\` (${commitInfo[0]}) — ${commitInfo[1]}`,
    `- pinned: \`${manifest.commit}\`${commit === manifest.commit ? "" : " (**--latest: differs from pin**)"}`,
    `- project: \`${manifest.project}\`; filters: ${filters.length ? filters.map((f) => `\`${f}\``).join(", ") : "(entire project)"}`,
    `- node ${process.version}, workers ${workers}, upstream versions: ${Object.entries(versions)
      .map(([k, v]) => `${k}@${v}`)
      .join(", ")}`,
    `- @ctrl/dom: the published package, installed in the checkout (${releaseInfo ?? "not used"}); ctrl-dom: \`ctrlDom({ testingLibrary: false })\`; ctrl-dom-full: ${allShims ? "`ctrlDom()`" : `\`ctrlDom({ testingLibrary: false, compileCache: true })\` + aliases for ${[...shimSet].map((x) => `@testing-library/${x}`).join(", ")}`} (default options, default userAgent)`,
    `- measurement: ${rounds} round(s), modes interleaved; wall/peak RSS are ${rounds > 1 ? "medians (wall range in parentheses)" : "single samples"}; ${workers} workers in every mode`,
    `- retry: ${values["upstream-retry"] ? "upstream (1)" : "0 (upstream's retry: 1 overridden in every mode)"}`,
    `- guards: ${guardFailures.length ? "**FAILED** — " + guardFailures.join("; ") : "one React id per mode, the installed @ctrl/dom with a single instance (probe), nothing loaded from this workspace, ctrl-dom-full loads no stock Testing Library — all OK"}`,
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
    if (r.reactIds?.length) notes.push(r.reactIds.length === 1 ? "1 React" : `**${r.reactIds.length} React ids**`);
    if (r.mode === "ctrl-dom-full") notes.push(`stock TL imports: ${r.stockTestingLibrary?.length ?? "?"}`);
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
  md.push("Raw Vitest JSON and logs: `downstream/radix/output/<mode>/` (gitignored).", "");
  writeFileSync(reportPath, md.join("\n"));
  console.log(`\nReport: ${relative(repo, reportPath)}`);
}
if (guardFailures.length) console.error(`\nGuard failures:\n- ${guardFailures.join("\n- ")}`);

// Exit non-zero when a run produced no report, a guard failed, the jsdom baseline failed, or the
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
