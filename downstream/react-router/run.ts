#!/usr/bin/env node
// React Router downstream suite: run the unmodified upstream remix-run/react-router Jest project
// of `packages/react-router` (routing, data routers, <Link>/<Form> navigation through
// window.history, fetchers, scroll restoration, ~2k tests) on
//   jsdom     upstream baseline (jest-environment-jsdom 30, upstream's config unchanged)
//   ctrl-dom   the published @ctrl/dom with `testEnvironment: "@ctrl/dom-jest-environment"`: only the
//             DOM environment swapped (stock Testing Library from upstream's lockfile)
//   ctrl-dom-full  the published @ctrl/dom with `preset: "@ctrl/dom"` and its jest-dom as setup file:
//             its Testing Library packages mapped over @testing-library/{react,dom,user-event,jest-dom}
// Both install `pnpm build`'s release/ctrl-dom and release/dom-jest-environment into the checkout
// (../release.ts): never our TypeScript sources or per-package dists.
//
//   node downstream/react-router/run.ts [--install] [--latest] [--preset smoke|all]
//        [--files a,b] [--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--rounds N] [--no-build] [--no-report]
//
// Copied from downstream/react-hook-form/run.ts (itself from downstream/react-aria; kept
// independent so the other runners stay stable). Upstream runs Jest in native ESM mode
// (`node --experimental-vm-modules`, ESM config, ESM test files, top-level await in a setup
// file), which the other Jest suites do not exercise. See README.md.

import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { buildRelease, describeRelease, installRelease } from '../release.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8')) as {
  repository: string;
  branch: string;
  commit: string;
  package: string;
  presets: Record<string, string[]>;
  exclude: string[];
};

const MODES = ['jsdom', 'ctrl-dom', 'ctrl-dom-full'] as const;
type Mode = (typeof MODES)[number];
const SHIM_PACKAGES = ['react', 'dom', 'user-event', 'jest-dom'] as const;

const { values } = parseArgs({
  options: {
    checkout: { type: 'string', default: join(here, 'checkout') },
    preset: { type: 'string', default: 'smoke' },
    files: { type: 'string' },
    modes: { type: 'string', default: MODES.join(',') },
    // Same explicit worker count for every mode (shared machine: keep timings comparable).
    workers: { type: 'string', default: String(Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2)))) },
    rounds: { type: 'string', default: '1' },
    latest: { type: 'boolean', default: false },
    install: { type: 'boolean', default: false },
    build: { type: 'boolean', default: true },
    report: { type: 'boolean', default: true },
    shims: { type: 'string', default: SHIM_PACKAGES.join(',') },
    grep: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
  allowNegative: true,
});

if (values.help) {
  console.log(
    'node downstream/react-router/run.ts [--install] [--latest] [--preset smoke|all | --files a,b] ' +
      '[--modes jsdom,ctrl-dom,ctrl-dom-full] [--workers N] [--rounds N] [--checkout PATH] [--no-build] [--no-report] ' +
      '[--shims react,dom,user-event,jest-dom] [--grep TEST_NAME_PATTERN]',
  );
  process.exit(0);
}

const checkout = resolve(values.checkout!);
const preset = values.files === undefined ? values.preset! : 'custom';
const presets: Record<string, string[]> = { ...manifest.presets };
if (values.files !== undefined)
  presets.custom = values.files
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
const filters = presets[preset];
if (filters === undefined)
  throw new Error(`Unknown preset ${preset}; use ${Object.keys(manifest.presets).join(', ')} or --files.`);
const modes = values.modes!.split(',').map((m) => m.trim()) as Mode[];
for (const mode of modes) if (!MODES.includes(mode)) throw new Error(`Unknown mode ${mode}; use ${MODES.join(', ')}`);
const workers = Number(values.workers);
const rounds = Number(values.rounds);
if (!Number.isSafeInteger(workers) || workers < 1) throw new Error('--workers must be a positive integer');
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error('--rounds must be a positive integer');
const shimSet = new Set(
  values
    .shims!.split(',')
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
      stdio: out ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    if (out) {
      for (const stream of [child.stdout!, child.stderr!]) {
        stream.on('data', (chunk: Buffer) => {
          out.write(chunk);
          process.stdout.write(chunk);
        });
      }
    }
    child.once('error', (error) => {
      out?.end();
      reject(error);
    });
    child.once('close', (code, signal) => {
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
  if (result.code !== 0) throw new Error(`${executable} ${argv.join(' ')} exited ${result.code ?? result.signal}`);
}

function git(argv: string[]): string {
  const result = spawnSync('git', argv, { cwd: checkout, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `git ${argv.join(' ')} failed`);
  return result.stdout.trim();
}

// ---------------------------------------------------------------------------------------------
// 1. Mirror upstream at the pinned commit (or upstream main with --latest)

const fetchRef = values.latest ? `refs/heads/${manifest.branch}` : manifest.commit;
if (!existsSync(join(checkout, '.git'))) {
  mkdirSync(dirname(checkout), { recursive: true });
  await checked('git', ['clone', '--no-checkout', '--depth', '1', manifest.repository, checkout], dirname(checkout));
  await checked('git', ['fetch', '--depth', '1', manifest.repository, fetchRef], checkout);
  await checked('git', ['checkout', '--detach', 'FETCH_HEAD'], checkout);
} else {
  if (git(['status', '--porcelain', '--untracked-files=no'])) {
    throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
  }
  if (values.latest || git(['rev-parse', 'HEAD']) !== manifest.commit) {
    // Detached checkout of the fetched commit; branches/untracked files are left alone, no reset/clean.
    await checked('git', ['fetch', '--depth', '1', manifest.repository, fetchRef], checkout);
    await checked('git', ['checkout', '--detach', 'FETCH_HEAD'], checkout);
  }
}
const commit = git(['rev-parse', 'HEAD']);
const commitInfo = git(['show', '-s', '--format=%cI%n%s', 'HEAD']).split('\n');
if (!values.latest && commit !== manifest.commit)
  throw new Error(`Checkout is ${commit}; expected pinned ${manifest.commit}.`);
if (git(['status', '--porcelain', '--untracked-files=no'])) {
  throw new Error(`Refusing to run: ${checkout} has local modifications of upstream tracked files.`);
}
for (const file of filters) {
  if (!existsSync(resolve(checkout, file))) throw new Error(`Test path not found in upstream checkout: ${file}`);
}

// ---------------------------------------------------------------------------------------------
// 2. Install upstream's own frozen dependencies

const upstreamPackage = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'));
if (values.install) {
  // Upstream's exact pnpm, frozen lockfile, lifecycle scripts off; only the root (Jest, Babel)
  // and packages/react-router with its workspace dependencies.
  await checked(
    'npx',
    [
      '--yes',
      upstreamPackage.packageManager,
      'install',
      '--frozen-lockfile',
      '--ignore-scripts',
      '--filter',
      upstreamPackage.name,
      '--filter',
      `{./${manifest.package}}...`,
    ],
    checkout,
  );
}
const jestBin = join(checkout, 'node_modules/jest/bin/jest.js');
if (!existsSync(jestBin)) throw new Error('Upstream dependencies are missing. Rerun with --install.');

const pkgDir = join(checkout, manifest.package);
function installedVersion(name: string): string | null {
  // The jsdom that matters is jest-environment-jsdom's (26), not the root's own jsdom devDependency.
  if (name === 'jsdom') {
    const env = realpathSync(join(checkout, 'node_modules/jest-environment-jsdom'));
    return JSON.parse(readFileSync(join(env, '../jsdom/package.json'), 'utf8')).version;
  }
  for (const base of [pkgDir, checkout]) {
    const pkg = join(base, 'node_modules', name, 'package.json');
    if (existsSync(pkg)) return JSON.parse(readFileSync(pkg, 'utf8')).version;
  }
  const prefix = name.replace('/', '+') + '@';
  const hit = readdirSync(join(checkout, 'node_modules/.pnpm')).find((d) => d.startsWith(prefix));
  return hit ? hit.slice(prefix.length).split('_')[0] : null;
}
const versions = Object.fromEntries(
  [
    'jest',
    'jest-environment-jsdom',
    'jsdom',
    'babel-jest',
    'react',
    'react-dom',
    '@testing-library/react',
    '@testing-library/dom',
    '@testing-library/user-event',
    '@testing-library/jest-dom',
  ].map((name) => [name, installedVersion(name)]),
);

// The ctrl-dom modes run the published @ctrl/dom (../release.ts): `pnpm build`, then copies of
// @ctrl/dom and @ctrl/dom-jest-environment in the checkout's node_modules, linked to the React
// packages/react-router resolves and to the checkout's own Jest packages. Jest resolves them from
// the tested package like any dependency, and loads the environment natively: it is under
// node_modules, so upstream's babel transform skips it, as it skips every installed bundle.
const ctrlDomModes = modes.some((m) => m !== 'jsdom');
if (ctrlDomModes) buildRelease(values.build!);
const installed = ctrlDomModes ? installRelease(checkout, { from: [pkgDir, checkout], jest: true }) : null;
const releaseInfo = ctrlDomModes ? describeRelease() : null;
const allShims = shimSet.size === SHIM_PACKAGES.length;

/** The installed `preset: "@ctrl/dom"`'s moduleNameMapper entries, per --shims name. */
const presetMapper: Partial<Record<string, Record<string, string>>> = {};
if (installed) {
  const preset = createRequire(import.meta.url)(join(installed.dom, 'jest-preset.cjs'));
  for (const [find, file] of Object.entries<string>(preset.moduleNameMapper)) {
    const name = /^\^@testing-library\/([a-z-]+)/.exec(find)?.[1];
    if (!name || !(SHIM_PACKAGES as readonly string[]).includes(name))
      throw new Error(`Unexpected @ctrl/dom jest-preset mapping ${find}; update downstream/react-router/run.ts`);
    (presetMapper[name] ??= {})[find] = file;
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Generate the per-mode wrapper Jest config (no upstream file is edited)

const output = join(here, 'output');
const results = join(here, 'results');
// Generated configs live in an untracked directory inside the tested package (so the probe resolves
// Testing Library and React from the package's node_modules, and @ctrl/* from the installed
// release, like a test file); removed after the run.
const harness = join(pkgDir, '.ctrl-dom-harness');
rmSync(harness, { recursive: true, force: true });
mkdirSync(harness, { recursive: true });

// The probe is copied next to the configs so its bare imports resolve like an upstream test's.
copyFileSync(join(here, 'probe.cjs'), join(harness, 'probe.cjs'));

const EXCLUDE_PATTERNS = manifest.exclude.map((f) => `/${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

function writeHarness(mode: Mode): string {
  const config = join(harness, `${mode}.config.mjs`);
  const ctrlDom = mode !== 'jsdom';
  const full = mode === 'ctrl-dom-full';
  // Configured as packages/dom/README.md tells Jest users, in place of upstream's testEnvironment
  // (which would also override the preset's). ctrl-dom: the environment alone. ctrl-dom-full: the
  // preset, or with a --shims subset the environment plus the preset's entries for those packages.
  const settings = ['testEnvironment: upstreamEnvironment,'];
  if (ctrlDom)
    settings[0] = full && allShims ? "preset: '@ctrl/dom'," : "testEnvironment: '@ctrl/dom-jest-environment',";
  // Deviation, both ctrl-dom modes: resolver.cjs records loads from this workspace (and stock
  // Testing Library in ctrl-dom-full) for the guards; in ctrl-dom-full it also points ES module
  // imports of the preset's `.cjs` targets at the ES bundles, which this native-ESM suite needs.
  if (ctrlDom) settings.push(`resolver: ${JSON.stringify(join(here, 'resolver.cjs'))},`);
  const mapper = full && !allShims ? Object.assign({}, ...[...shimSet].map((s) => presetMapper[s])) : {};
  // Jest resolves setup files without moduleNameMapper, so (packages/dom/README.md) the jest-dom setup
  // file becomes "@ctrl/dom/jest-dom". React Router's `@jest-environment node` files (server
  // runtime, SSR) load it too, without a DOM: the published bridges then load @ctrl/dom themselves.
  const jestDom = full && shimSet.has('jest-dom');
  writeFileSync(
    config,
    `// Generated by downstream/react-router/run.ts for mode ${mode}. Wraps upstream's jest config unmodified.
import upstream from '../jest.config.js';
const { testEnvironment: upstreamEnvironment, ...base } = upstream;
if (upstreamEnvironment !== 'jest-environment-jsdom') throw new Error('Upstream testEnvironment changed (' + upstreamEnvironment + '); update downstream/react-router/run.ts');
if (base.resolver) throw new Error('Upstream now has a custom resolver; update downstream/react-router/run.ts');
${jestDom ? "if (!base.setupFilesAfterEnv?.includes('@testing-library/jest-dom')) throw new Error('Upstream no longer sets up @testing-library/jest-dom; update downstream/react-router/run.ts');\n" : ''}export default {
  ...base,
  rootDir: ${JSON.stringify(pkgDir)},
  reporters: ['default'],
  cacheDirectory: ${JSON.stringify(join(checkout, 'node_modules/.cache/jest-ctrl-dom', mode))},
  ${settings.join('\n  ')}
  setupFilesAfterEnv: [${JSON.stringify(join(harness, 'probe.cjs'))}, ...(base.setupFilesAfterEnv ?? [])${jestDom ? ".map((file) => (file === '@testing-library/jest-dom' ? '@ctrl/dom/jest-dom' : file))" : ''}],
  moduleNameMapper: { ...base.moduleNameMapper, ...${JSON.stringify(mapper, null, 2)} },
  // manifest.json \`exclude\` (every mode): files that need the package's build output.
  testPathIgnorePatterns: [...(base.testPathIgnorePatterns ?? ['/node_modules/']), ...${JSON.stringify(EXCLUDE_PATTERNS)}],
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
  /** Modules resolved from this repository outside the checkout (our sources, dists, release/). */
  workspaceLoads?: string[];
  /** ctrl-dom-full: stock Testing Library modules resolved for a package --shims substitutes. */
  stockTestingLibrary?: string[];
  wallSamples?: number[];
  rssSamples?: number[];
  /** Tests whose status differed between rounds (intermittent on this engine). */
  unstable?: string[];
}

/** `useNavigate`, `dom/data-browser-router`, `router/fetchers`, … */
function componentOf(file: string): string {
  const m = /__tests__\/(.+?)-test\.[jt]sx?$/.exec(file);
  return m ? m[1] : '(other)';
}

function collect(report: any): Map<string, Assertion> {
  const out = new Map<string, Assertion>();
  for (const file of report.testResults ?? []) {
    const rel = relative(checkout, file.name);
    const seen = new Map<string, number>();
    for (const t of file.assertionResults ?? []) {
      const n = (seen.get(t.fullName) ?? 0) + 1;
      seen.set(t.fullName, n);
      const key = `${rel} :: ${t.fullName}${n > 1 ? ` [${n}]` : ''}`;
      const status =
        t.status === 'pending' || t.status === 'todo' || t.status === 'skipped' || t.status === 'disabled'
          ? 'skipped'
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
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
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
      const jsonPath = join(modeOut, 'report.json');
      const logPath = join(modeOut, 'jest.log');
      const jestArgs = [
        // Upstream's `pnpm test`: Jest's native ESM support.
        '--experimental-vm-modules',
        '--no-warnings=ExperimentalWarning',
        jestBin,
        '--config',
        config,
        '--ci',
        // Cycle-safe replacement for `--json --outputFile` (see json-reporter.cjs).
        '--reporters',
        'default',
        '--reporters',
        join(here, 'json-reporter.cjs'),
        '--maxWorkers',
        String(workers),
        ...(values.grep ? ['--testNamePattern', values.grep] : []),
        ...filters,
      ];
      console.log(
        `\n=== React Router ${preset}: ${mode}, round ${round}/${rounds} (unmodified upstream tests, ${workers} workers) ===`,
      );
      const start = performance.now();
      // /usr/bin/time -l (macOS) reports the peak RSS of jest and the workers it reaps.
      const timed = existsSync('/usr/bin/time') && process.platform === 'darwin';
      // process.execPath, not `node` from PATH: every mode runs on this Node (26+, needed by
      // @ctrl/dom-jest-environment).
      const env = {
        FORCE_COLOR: '0',
        TZ: 'UTC',
        CTRL_DOM_RR_JSON: jsonPath,
        CTRL_DOM_RR_MODE: mode,
        CTRL_DOM_RR_SHIMS: mode === 'ctrl-dom-full' ? [...shimSet].join(',') : '',
        CTRL_DOM_RR_RECEIPTS: join(modeOut, 'environments.jsonl'),
        // probe.cjs and resolver.cjs (ctrl-dom modes)
        CTRL_DOM_RR_INSTALLED: installed?.dom ?? '',
        CTRL_DOM_RR_REPO: repo,
        CTRL_DOM_RR_CHECKOUT: checkout,
        CTRL_DOM_RR_RESOLUTIONS: join(modeOut, 'resolutions.jsonl'),
      };
      const result = await run(
        timed ? '/usr/bin/time' : process.execPath,
        timed ? ['-l', process.execPath, ...jestArgs] : jestArgs,
        checkout,
        logPath,
        env,
      );
      const wallMs = Math.round(performance.now() - start);
      const log = readFileSync(logPath, 'utf8');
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
        const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
        r.assertions = collect(report);
        const statuses = [...r.assertions.values()].map((a) => a.status);
        r.passed = statuses.filter((s) => s === 'passed').length;
        r.failed = statuses.filter((s) => s === 'failed').length;
        r.skipped = statuses.filter((s) => s === 'skipped').length;
        r.total = statuses.length;
        r.files = report.testResults.length;
        r.suiteErrors = report.testResults
          .filter((f: any) => f.status === 'failed' && (f.assertionResults?.length ?? 0) === 0)
          .map((f: any) => ({
            file: relative(checkout, f.name),
            message: stripVTControlCharacters(String(f.message ?? ''))
              .trim()
              .split('\n')
              .slice(0, 8)
              .join('\n'),
          }));
      }
      const receipts = readJsonl(join(modeOut, 'environments.jsonl'));
      r.receipts = receipts.length;
      r.receiptErrors = [...new Set(receipts.filter((x) => x.error).map((x) => x.error as string))];
      r.reactIds = [...new Set(receipts.filter((x) => x.react !== undefined).map((x) => x.react as string))];
      // resolver.cjs (ctrl-dom modes): nothing may come from this workspace, only from the checkout;
      // ctrl-dom-full loads no stock copy of a package it substitutes.
      const resolutions = readJsonl(join(modeOut, 'resolutions.jsonl'));
      r.workspaceLoads = [
        ...new Set(resolutions.filter((x) => x.kind === 'workspace').map((x) => `${x.request} -> ${x.id}`)),
      ];
      r.stockTestingLibrary = [
        ...new Set(
          resolutions
            .filter((x) => x.kind === 'stock' && shimSet.has(/\/@testing-library\/([a-z-]+)\//.exec(x.id)![1]))
            .map((x) => `${x.request} -> ${relative(checkout, x.id)}`),
        ),
      ];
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
        join(modeOut, 'summary.json'),
        JSON.stringify(
          { ...r, assertions: undefined, round, rounds, commit, preset, filters, versions, node: process.version },
          null,
          2,
        ) + '\n',
      );
      console.log(
        `${mode}: ${r.passed ?? '?'} passed, ${r.failed ?? '?'} failed, ${r.skipped ?? '?'} skipped in ${(wallMs / 1000).toFixed(1)}s` +
          (r.peakRssBytes ? `, peak RSS ${(r.peakRssBytes / 2 ** 20).toFixed(0)} MiB` : ''),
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
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  let line = lines[0] ?? '(no message)';
  // Jest's matcher failures start with `expect(x).toY()`; the next lines carry the substance.
  if (line.startsWith('expect(') && lines[1]) line = `${line} ${lines.slice(1, 3).join(' ')}`;
  if (line.length > 180) line = line.slice(0, 180);
  return line
    .replace(/\b\d+(\.\d+)?(px|ms)?\b/g, 'N')
    .replace(/"[^"]{40,}"/g, '"…"')
    .replace(/'[^']{40,}'/g, "'…'");
}

const date = new Date().toLocaleDateString('sv-SE');
const reportPath = join(results, `${date}-${preset}.md`);
if (values.report) {
  mkdirSync(results, { recursive: true });
  rmSync(reportPath, { force: true });
  const baseline = runs.find((r) => r.mode === 'jsdom')?.assertions;
  const mib = (b: number | null): string => (b ? `${(b / 2 ** 20).toFixed(0)} MiB` : 'n/a');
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
  md.push(`# React Router downstream: \`${preset}\` (${date})`, '');
  md.push(
    `- upstream: ${manifest.repository.replace(/\.git$/, '')} @ \`${commit}\` (${commitInfo[0]}) — ${commitInfo[1]}`,
    `- pinned: \`${manifest.commit}\`${commit === manifest.commit ? '' : ' (**--latest: differs from pin**)'}`,
    `- Jest project: \`${manifest.package}\` (native ESM, --experimental-vm-modules); filters: ${filters.length ? filters.map((f) => `\`${f}\``).join(', ') : '(all files)'}`,
    `- node ${process.version}, Jest workers ${workers}, upstream versions: ${Object.entries(versions)
      .map(([k, v]) => `${k}@${v}`)
      .join(', ')}`,
    `- @ctrl/dom: the published packages, installed in the checkout (${releaseInfo ?? 'not used'}); ctrl-dom: \`testEnvironment: "@ctrl/dom-jest-environment"\`; ctrl-dom-full: ${allShims ? '`preset: "@ctrl/dom"`' : `\`testEnvironment\` + the preset's mapping for ${[...shimSet].map((x) => `@testing-library/${x}`).join(', ')}`}${shimSet.has('jest-dom') ? ', setup file `@ctrl/dom/jest-dom`' : ''}`,
    `- measurement: ${rounds} round(s), modes interleaved; wall/peak RSS are ${rounds > 1 ? 'medians (wall range in parentheses)' : 'single samples'}`,
    '',
  );
  md.push('## Per-mode results', '');
  md.push(
    '| mode | passed | failed | skipped | total | files | suite errors | exit | wall | peak RSS | env receipts | notes |',
  );
  md.push('| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --- |');
  for (const r of runs) {
    const notes: string[] = [];
    if (!r.reportFound) notes.push('**no JSON report**');
    if (r.reactIds?.length) notes.push(r.reactIds.length === 1 ? '1 React' : `**${r.reactIds.length} React paths**`);
    if (r.receiptErrors?.length) notes.push(`**probe errors: ${r.receiptErrors.join('; ')}**`);
    if (r.workspaceLoads?.length) notes.push(`**loaded from this workspace: ${r.workspaceLoads.join(', ')}**`);
    if (r.stockTestingLibrary?.length) notes.push(`**stock Testing Library: ${r.stockTestingLibrary.join(', ')}**`);
    if (r.unstable?.length) notes.push(`**${r.unstable.length} tests changed status between rounds**`);
    md.push(
      `| ${r.mode} | ${r.passed ?? '?'} | ${r.failed ?? '?'} | ${r.skipped ?? '?'} | ${r.total ?? '?'} | ${r.files ?? '?'} | ${r.suiteErrors?.length ?? '?'} | ${r.code ?? r.signal} | ${wall(r)} | ${mib(median(r.rssSamples ?? []))} | ${r.receipts ?? 0} | ${notes.join('; ')} |`,
    );
  }
  md.push('');

  for (const r of runs) {
    if (!r.assertions) continue;
    const failures = [...r.assertions.values()].filter((a) => a.status === 'failed');
    md.push(`## ${r.mode}`, '');
    if (r.suiteErrors?.length) {
      md.push('### Suite errors (file failed to load)', '');
      for (const e of r.suiteErrors) md.push(`- \`${e.file}\`: ${signature(e.message.replace(/^●.*$/m, ''))}`);
      md.push('');
    }
    if (baseline && r.mode !== 'jsdom') {
      const regress = [...r.assertions.values()].filter(
        (a) => a.status === 'failed' && baseline.get(a.key)?.status === 'passed',
      );
      const missing = [...baseline.keys()].filter((k) => !r.assertions!.has(k));
      const added = [...r.assertions.keys()].filter((k) => !baseline.has(k));
      const newSkips = [...r.assertions.values()].filter(
        (a) => a.status === 'skipped' && baseline.get(a.key)?.status === 'passed',
      );
      const fixed = [...r.assertions.values()].filter(
        (a) => a.status === 'passed' && baseline.get(a.key)?.status === 'failed',
      );
      md.push(
        `Compared with jsdom: **${regress.length} pass on jsdom but fail here**, ${missing.length} missing, ${added.length} added, ${newSkips.length} newly skipped, ${fixed.length} fail on jsdom but pass here.`,
        '',
      );
      if (regress.length) {
        md.push('### Pass on jsdom, fail here', '');
        md.push('<details><summary>' + regress.length + ' tests</summary>', '');
        for (const a of regress) md.push(`- \`${a.key}\` — ${signature(a.messages[0] ?? '')}`);
        md.push('', '</details>', '');
      }
      if (r.unstable?.length) {
        md.push('### Changed status between rounds', '');
        for (const k of r.unstable) md.push(`- \`${k}\``);
        md.push('');
      }
      if (missing.length) {
        md.push('<details><summary>missing vs jsdom (' + missing.length + ')</summary>', '');
        for (const k of missing.slice(0, 300)) md.push(`- \`${k}\``);
        md.push('', '</details>', '');
      }
    }
    if (failures.length) {
      const byComponent = new Map<string, number>();
      const bySignature = new Map<string, { count: number; components: Set<string>; example: string }>();
      for (const f of failures) {
        byComponent.set(f.component, (byComponent.get(f.component) ?? 0) + 1);
        const sig = signature(f.messages[0] ?? '');
        const entry = bySignature.get(sig) ?? { count: 0, components: new Set(), example: f.key };
        entry.count++;
        entry.components.add(f.component);
        bySignature.set(sig, entry);
      }
      md.push('### Failures by test file', '', '| file | failed |', '| --- | --: |');
      for (const [c, n] of [...byComponent].sort((a, b) => b[1] - a[1])) md.push(`| ${c} | ${n} |`);
      md.push(
        '',
        '### Failures by error signature',
        '',
        '| count | signature | files | example |',
        '| --: | --- | --- | --- |',
      );
      for (const [sig, e] of [...bySignature].sort((a, b) => b[1].count - a[1].count)) {
        md.push(
          `| ${e.count} | ${sig.replace(/\|/g, '\\|').replace(/`/g, "'")} | ${[...e.components].slice(0, 8).join(', ')}${e.components.size > 8 ? ', …' : ''} | \`${e.example.replace(/\|/g, '\\|')}\` |`,
        );
      }
      md.push('');
    } else md.push('No failing tests.', '');
  }
  md.push('Raw Jest JSON, logs and probe receipts: `downstream/react-router/output/<mode>/` (gitignored).', '');
  writeFileSync(reportPath, md.join('\n'));
  console.log(`\nReport: ${relative(repo, reportPath)}`);
}

// Exit non-zero when a run produced no report, a test file ran without a passing identity probe,
// something loaded from this workspace or (ctrl-dom-full) a substituted stock Testing Library, the
// jsdom baseline fails, or the discovered test set differs from jsdom (assertion failures alone
// are expected for ctrl-dom modes).
const baselineRun = runs.find((r) => r.mode === 'jsdom');
process.exitCode = runs.some(
  (r) =>
    !r.reportFound ||
    (r.receiptErrors?.length ?? 0) > 0 ||
    (r.reactIds?.length ?? 0) > 1 ||
    (r.workspaceLoads?.length ?? 0) > 0 ||
    (r.stockTestingLibrary?.length ?? 0) > 0 ||
    ((r.files ?? 0) > (r.suiteErrors?.length ?? 0) && r.receipts === 0) ||
    (r.mode === 'jsdom' && r.code !== 0) ||
    (baselineRun?.assertions && r.assertions && r.assertions.size !== baselineRun.assertions.size),
)
  ? 1
  : 0;
