// `pnpm bench:compare`: regression check between two checkouts of this repository (CI runs it
// on every pull request: .github/workflows/bench.yml). Both must be clean checkouts with
// dependencies installed (and `pnpm build` run, for the startup rows): the main working tree
// times ~10% differently from a fresh checkout of the same commit, so never compare against it.
//
//   node bench/compare.ts --base ../base --head .   [--samples 7] [--workloads react/,dom/]
//        [--bundles] [--threshold 0.10] [--markdown summary.md] [--json results.json]
//
// Every sample is a fresh process (bench/worker.ts of that checkout). For each sample index, each
// workload runs base then head, or head then base on odd samples, so drift hits both sides
// equally, and the verdict uses the pairs: a metric regresses when the median of the per-sample
// head/base ratios exceeds 1 + threshold and the medians differ by more than a noise floor
// (sub-millisecond rows and tiny allocations are dominated by per-call overhead). Median time and
// allocation per iteration (bench/worker.ts gcCosts) are checked; heap after GC and peak RSS are
// reported next to them. Exits 1 on any regression or failed sample.
//
// A row rarely needs all --samples pairs. It stops after three when both metrics are well clear of
// the gate (`clear` below), and otherwise as soon as the verdict from all of them can only be "not
// regressed" (`decided`), which for a flat row is a little over half.
//
// --bundles measures every row from packages/*/dist, as the startup rows always are: what CI
// does, having just built both checkouts. Without it rows load the sources, so a local checkout
// that was edited and not rebuilt is not measured stale.

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { SampleResult } from "./worker.ts";
import { median } from "./lib/stats.ts";

const { values: flags } = parseArgs({
  options: {
    base: { type: "string" },
    head: { type: "string", default: "." },
    samples: { type: "string", default: "7" },
    bundles: { type: "boolean", default: false },
    workloads: { type: "string" },
    threshold: { type: "string", default: "0.10" },
    "min-ms": { type: "string", default: "0.5" },
    "min-alloc-mb": { type: "string", default: "0.25" },
    markdown: { type: "string" },
    json: { type: "string" },
    timeout: { type: "string", default: "300" },
  },
});

if (flags.base === undefined) {
  console.error("usage: node bench/compare.ts --base <checkout> [--head <checkout>] [--samples N] [--workloads ids]");
  process.exit(2);
}

const sides = { base: resolve(flags.base), head: resolve(flags.head) } as const;
type Side = keyof typeof sides;
for (const [side, dir] of Object.entries(sides)) {
  if (!existsSync(join(dir, "bench/worker.ts")))
    throw new Error(`--${side} ${dir} is not a checkout of this repository`);
}

/**
 * Each checkout's configuration names (bench/lib/configs.ts CONFIGS). A checkout from before a
 * rename lists the same configurations in the same order, so the plan's names (the head's) map to
 * the base's by position.
 */
const configNames: Record<Side, string[]> = { base: configsOf(sides.base), head: configsOf(sides.head) };
function configsOf(dir: string): string[] {
  const list = /export const CONFIGS = \[([^\]]*)\]/.exec(readFileSync(join(dir, "bench/lib/configs.ts"), "utf8"))?.[1];
  if (list === undefined) throw new Error(`${dir}: no CONFIGS in bench/lib/configs.ts`);
  return [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}
if (configNames.base.length !== configNames.head.length)
  throw new Error(`base and head list different configurations: ${configNames.base} vs ${configNames.head}`);
const configOf = (side: Side, config: string): string => configNames[side][configNames.head.indexOf(config)];

/**
 * Workload → configuration measured: our full stack for React rows, the DOM alone otherwise;
 * startup from the bundles users load.
 *
 * Every row is two processes per sample, so a row is here when the gate can fire on it and no
 * other row runs the same code. The floors decide the first part: a metric has to grow by
 * max(10%, floor / its value), which is +50% at 1 ms or 0.5 MB and +100% at 0.5 ms or 0.25 MB (CI
 * runners time about 3x a laptop). Left to `pnpm bench`:
 *  - a second size of a row that is here: startup/import (inside startup/env),
 *    react/form-20-rerender (form-100);
 *  - too small for either floor, and what breaks them shows elsewhere: dom/event-propagation-30,
 *    dom/mutation-observer-50, dom/selector-warm, dom/mutation-query (0.05–0.2 ms, under 0.15 MB;
 *    role-selector-query keeps the selector engine and its invalidation in the gate);
 *  - partly covered and too small to add much: dom/create-4k and dom/attr-revisions
 *    (build-1000-rows), dom/inline-style-positions (the other inline style rows);
 *  - not gated by what they are for: react/mount-unmount-churn (a retention slope),
 *    dom/deep-clone (failure messages and <selectedcontent> are the only deep clones).
 * Small rows that stay guard a cache whose loss is a multiple, not a percentage:
 * dom/computed-style-mutation is 0.07 MB because benign mutations keep style records (0.70 MB
 * without that).
 */
const PLAN: Array<[workload: string, config: string]> = [
  ["startup/env", "ctrl-dom-dist"],
  ["startup/first-render", "ctrl-dom-full-dist"],
  ...[
    "react/form-10-getByRole",
    "react/fill-10-submit",
    "react/form-100-rerender",
    "react/keyed-list-1000",
    "react/text-queries",
    "react/findby-waitfor",
    "react/styled-form-rerender",
    // A click that removes its target: selection ranges and listeners on a node leaving the tree,
    // which typing into fields that stay (fill-10-submit) never reaches.
    "react/click-remove",
  ].map((w): [string, string] => [w, "ctrl-dom-full"]),
  // The stock Testing Library path (getComputedStyle per element and ancestor) under author styles.
  ["react/styled-form-rerender", "ctrl-dom"],
  ...[
    "dom/build-1000-rows",
    "dom/innerhtml-250",
    "dom/role-selector-query",
    // Inline style writes as React makes them (the style attribute is serialized on demand:
    // CSSStyleDeclaration._changed): longhands, shorthand expansion, values changed in place. The
    // allocation gate catches a write path that serializes again (1.28 → 1.85 MB on the mount row).
    "dom/inline-style-mount",
    "dom/inline-style-shorthand-mount",
    "dom/inline-style-churn",
    "dom/computed-style-mutation",
    "dom/window-churn",
  ].map((w): [string, string] => [w, "ctrl-dom"]),
];

const patterns = flags.workloads?.split(",").filter(Boolean);
const plan = PLAN.filter(([w]) => !patterns || patterns.some((p) => w === p || w.startsWith(p))).map(
  ([w, c]): [string, string] => [w, flags.bundles && !c.endsWith("-dist") ? `${c}-dist` : c],
);
const samples = Number(flags.samples);
if (!Number.isInteger(samples) || samples < 1) throw new Error(`--samples ${flags.samples}: not a positive integer`);
if (plan.length === 0) throw new Error(`--workloads ${flags.workloads}: no row of the plan matches`);
const threshold = Number(flags.threshold);
const minMs = Number(flags["min-ms"]);
const minAllocMB = Number(flags["min-alloc-mb"]);
const timeoutMs = Number(flags.timeout) * 1000;

/**
 * Node's compile cache (type-stripped sources and V8's code cache, keyed by path and content), one
 * directory per checkout. A sample's timed iterations are a few percent of its process: the rest
 * is importing several hundred modules, and reading them from the cache takes about a quarter off
 * the process (390 → 300 ms for a DOM row) without touching what is timed. The first sample of a
 * row fills the cache on both sides. Startup rows time those imports, so they run with the cache
 * disabled (the environment would otherwise turn it on under CTRL_DOM_COMPILE_CACHE).
 */
const compileCache = mkdtempSync(join(tmpdir(), "ctrl-dom-bench-"));
process.on("exit", () => rmSync(compileCache, { recursive: true, force: true }));
const { NODE_COMPILE_CACHE: _inherited, ...inheritedEnv } = process.env;
const coldEnv = { ...inheritedEnv, NODE_DISABLE_COMPILE_CACHE: "1" };

function runSample(side: Side, workload: string, config: string): Promise<SampleResult> {
  const dir = sides[side];
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      ["--expose-gc", "--no-warnings", join(dir, "bench/worker.ts"), workload, configOf(side, config)],
      {
        cwd: join(dir, "bench"),
        env: workload.startsWith("startup/")
          ? coldEnv
          : { ...inheritedEnv, NODE_COMPILE_CACHE: join(compileCache, side) },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const line = out.split("\n").findLast((l) => l.startsWith("@@RESULT "));
      if (line) return done(JSON.parse(line.slice("@@RESULT ".length)));
      done({
        ok: false,
        workload,
        config,
        error: `${side}: worker exited ${code ?? signal}\n${err.trim().split("\n").slice(-4).join("\n")}`,
      } as SampleResult);
    });
  });
}

interface Row {
  workload: string;
  config: string;
  base: SampleResult[];
  head: SampleResult[];
  /** Passed the three-pair screen. */
  clear: boolean;
}
const rows: Row[] = plan.map(([workload, config]) => ({ workload, config, base: [], head: [], clear: false }));

interface Metric {
  base: number;
  head: number;
  /** Median of per-sample head/base ratios. */
  ratio: number;
  regressed: boolean;
}

type Read = (r: SampleResult) => number | undefined;
const readTime: Read = (r) => r.medianMs;
const readAlloc: Read = (r) => r.extra?.allocMB;

function pairsOf(row: Row, read: Read): Array<[base: number, head: number]> {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < Math.min(row.base.length, row.head.length); i++) {
    const b = read(row.base[i]);
    const h = read(row.head[i]);
    if (b !== undefined && h !== undefined && Number.isFinite(b) && Number.isFinite(h)) pairs.push([b, h]);
  }
  return pairs;
}
const ratioOf = ([b, h]: [number, number]) => (b === 0 ? (h === 0 ? 1 : Infinity) : h / b);

function metric(row: Row, read: Read, floor: number | null): Metric | null {
  const pairs = pairsOf(row, read);
  if (pairs.length === 0) return null;
  const base = median(pairs.map(([b]) => b));
  const head = median(pairs.map(([, h]) => h));
  const ratio = median(pairs.map(ratioOf));
  const regressed = floor !== null && ratio > 1 + threshold && head - base > floor;
  return { base, head, ratio, regressed };
}

/** How many of `samples` values at or under a bound put their median at or under it. */
const majority = (samples >> 1) + 1;

/**
 * Whether `metric` can still come out regressed once the row has all `samples` pairs, given the
 * ones it has. It cannot when a majority of the ratios are already within the threshold (their
 * median then is, whatever the rest are), or when the medians can no longer end up a floor apart:
 * more pairs only lower the majority-th smallest head seen so far, and the base median is at
 * least the value that many places below it among the bases seen once the missing ones are
 * assumed smaller than all of them.
 */
function decided(row: Row, read: Read, floor: number): boolean {
  const pairs = pairsOf(row, read);
  const k = pairs.length;
  if (k === 0) return row.head.length > 0; // a row without this metric (startup rows allocate nothing we count)
  if (pairs.filter((p) => ratioOf(p) <= 1 + threshold).length >= majority) return true;
  const baseRank = ((samples + 1) >> 1) - (samples - k);
  if (k < majority || baseRank < 1) return false;
  const heads = pairs.map(([, h]) => h).sort((a, b) => a - b);
  const bases = pairs.map(([b]) => b).sort((a, b) => a - b);
  return heads[majority - 1] - bases[baseRank - 1] <= floor;
}

/**
 * The screen after the first `SCREEN` pairs: a metric is clear of the gate when every ratio so far
 * is within a quarter of the threshold, or no head value is more than half a floor above any base
 * value. Unlike `decided` this is a bet, on three pairs agreeing: replaying recorded CI and laptop
 * pairs with regressions of 12–60% injected, it passed 0.2% or less of the rows that all nine
 * pairs fail, for 13–31% fewer processes on unchanged code.
 */
const SCREEN = 3;
function clear(row: Row, read: Read, floor: number): boolean {
  const pairs = pairsOf(row, read);
  if (pairs.length === 0) return row.head.length > 0;
  if (pairs.every((p) => ratioOf(p) <= 1 + threshold / 4)) return true;
  return Math.max(...pairs.map(([, h]) => h)) - Math.min(...pairs.map(([b]) => b)) <= floor / 2;
}

const errored = (row: Row) => row.base.some((r) => !r.ok) || row.head.some((r) => !r.ok);

const started = performance.now();
for (let s = 0; s < samples; s++) {
  // Once, and only where it can save a pair: asking again after every sample would give a
  // regression a new chance to pass each time.
  if (s === SCREEN && SCREEN < majority) {
    for (const row of rows) row.clear = clear(row, readTime, minMs) && clear(row, readAlloc, minAllocMB);
  }
  const sampling = rows.filter(
    (row) => !errored(row) && !row.clear && !(decided(row, readTime, minMs) && decided(row, readAlloc, minAllocMB)),
  );
  if (sampling.length === 0) break;
  for (const row of sampling) {
    const order: Side[] = s % 2 === 0 ? ["base", "head"] : ["head", "base"];
    for (const side of order) row[side].push(await runSample(side, row.workload, row.config));
  }
  const elapsed = (performance.now() - started) / 1000;
  console.error(`sample ${s + 1}/${samples} done: ${sampling.length} rows (${elapsed.toFixed(0)} s)`);
}

const fmt = (x: number, digits = 2) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(digits));
const pct = (m: Metric) => `${m.ratio >= 1 ? "+" : ""}${((m.ratio - 1) * 100).toFixed(1)}%`;
const cell = (m: Metric | null, unit: string) =>
  m === null ? "–" : `${fmt(m.base)} → ${fmt(m.head)} ${unit} (${pct(m)})${m.regressed ? " **regressed**" : ""}`;

const lines = [
  `## Benchmark: head vs base`,
  "",
  `Up to ${samples} interleaved samples per side, fresh process each; a row stops after ${SCREEN} when it is well clear of the gate, or once its ${samples}-sample verdict can only be a pass. Regression: median per-sample ratio > ${(1 + threshold).toFixed(2)} and a change above ${minMs} ms / ${minAllocMB} MB.`,
  "",
  "| workload | config | median time | allocated / iteration | heap after GC | peak RSS | samples |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
const failures: string[] = [];
const report: unknown[] = [];
for (const row of rows) {
  const failed = [...row.base, ...row.head].find((r) => !r.ok);
  if (failed) {
    // A workload the base checkout does not have yet is not a failure.
    if (row.base.some((r) => !r.ok && /unknown workload/.test(r.error ?? ""))) {
      lines.push(`| ${row.workload} | ${row.config} | new in head | | | | |`);
      continue;
    }
    failures.push(`${row.workload} (${row.config}): ${failed.error}`);
    lines.push(`| ${row.workload} | ${row.config} | **failed** | | | | |`);
    continue;
  }
  const time = metric(row, readTime, minMs);
  const alloc = metric(row, readAlloc, minAllocMB);
  const heap = metric(row, (r) => r.heapMB, null);
  const rss = metric(row, (r) => r.maxRssMB, null);
  for (const [name, m] of [
    ["time", time],
    ["allocation", alloc],
  ] as const) {
    if (m?.regressed) failures.push(`${row.workload} (${row.config}): ${name} ${pct(m)}`);
  }
  lines.push(
    `| ${row.workload} | ${row.config} | ${cell(time, "ms")} | ${cell(alloc, "MB")} | ${cell(heap, "MB")} | ${cell(rss, "MB")} | ${row.head.length} |`,
  );
  report.push({ workload: row.workload, config: row.config, time, alloc, heap, rss, base: row.base, head: row.head });
}
lines.push(
  "",
  failures.length
    ? `**${failures.length} regression(s)**:\n\n${failures.map((f) => `- ${f}`).join("\n")}`
    : "No regressions.",
  "",
);

const markdown = lines.join("\n");
console.log(markdown);
if (flags.markdown) writeFileSync(flags.markdown, markdown);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
if (flags.json) writeFileSync(flags.json, JSON.stringify({ samples, threshold, rows: report }, null, 2));
process.exitCode = failures.length ? 1 : 0;
