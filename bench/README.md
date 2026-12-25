# Benchmarks

Compares @ctrl/dom with **jsdom** and **happy-dom**, both with stock `@testing-library/*`. Runs under
Node or Bun.

This file covers how to run, read and profile the benchmarks. Before/after numbers for a change go in
its commit message or pull request, not here.

## Run

```sh
pnpm bench                                        # every workload, default configs, 5 samples
pnpm bench --list                                 # workloads (with descriptions) and configs
pnpm bench --workloads dom/,react/form            # ids or id prefixes, comma separated
pnpm bench --skip react/fill                      # exclude ids or prefixes
pnpm bench --configs jsdom,ctrl-dom --samples 3   # subset of configurations
pnpm bench --iterations 5 --warmup 1              # override per-workload iteration counts
pnpm bench --name before-cache                    # results file name suffix
pnpm bench --keep-going                           # keep sampling a config after it errors
```

`pnpm bench` builds first. Results go to `bench/results/<date>-<name>.md` (tables) and `.json` (raw
samples), both gitignored.

For Bun, build first and launch the runner with Bun, so each worker uses the same executable:

```sh
bun bench/run.ts --workloads dom/create-4k,react/form
```

Bun reports use a `bun-` filename prefix and leave out V8's allocation and GC counters. The ctrl-dom
configs load `@ctrl/dom/register`. When Bun's built-in undici lacks `interceptors.decompress`, the
jsdom worker loads jsdom's installed copy, and the timed import includes that.

## Configurations

| config | DOM | testing stack |
| --- | --- | --- |
| `jsdom` | jsdom, installed by Vitest's own `jsdom` environment code | stock `@testing-library/{dom,react,user-event,jest-dom}` |
| `happy-dom` | happy-dom, via Vitest's own `happy-dom` environment code | stock |
| `ctrl-dom` | `@ctrl/dom` via `@ctrl/dom/vitest-environment` | stock (only the environment swapped) |
| `ctrl-dom-full` | `@ctrl/dom` | `@ctrl/dom/testing-library`, `/react`, `/user-event`, `/jest-dom` |
| `ctrl-dom-dist`, `ctrl-dom-full-dist` | aliases of the two above, for `compare.ts` against older checkouts | |

All `ctrl-dom*` configs run the built bundles in `packages/*/dist/`. The runner warns when
`packages/dom/dist` is older than `src/`. By default `dom/*` workloads run `jsdom`, `happy-dom` and
`ctrl-dom`, `react/*` the first four configs, and `startup/*` all six.

## Workloads

`pnpm bench --list` describes each one. Three families:

- **`startup/*`**: one cold sample per fresh process, timed from before the first import. `import` loads
  the DOM library, `env` adds the window and globals (Vitest's per-file setup), and `first-render` adds
  React, the testing stack, one render and one `getByRole`.
- **`react/*`**: development React 19 with Testing Library. Unmounts and resets are untimed.
- **`dom/*`**: DOM operations without a testing stack. A few stress rows run only on ctrl-dom, and
  `dom/detached-labels` and `dom/shadow-slot-rename` leave out happy-dom because it returns wrong results.

`react/mount-unmount-churn`, `dom/window-churn` and `dom/row-positions-shuffled-churn` also report heap
growth per cycle after GC, which is about 0 without leaks. The leak suite asserts retention:
`pnpm test --project compat:leaks`.

Every iteration checks its result outside the timed section, so a DOM that skips work fails instead of
looking fast. Failures appear in the table and under `## Errors`, and only the failing config stops.

## Method

- Every sample is a fresh `node --expose-gc worker.ts <workload> <config>`, which isolates module
  caches, JIT state and heap growth. Each sample index runs every config, in rotating order, reversed on
  odd samples.
- The worker deletes `console.createTask` and `console.timeStamp` before importing anything, because
  Vitest's and Jest's `new Console()` lacks them (see [React's development build and
  V8](#reacts-development-build-and-v8)).
- A process runs its `warmup` iterations untimed, then reports the median of its timed `iterations`.
  Table cells are the median and `[min–max]` of those values. `vs jsdom` compares medians.
- `heap MB` is `heapUsed` after two forced GCs with the fixture still alive. `peak RSS MB` is the
  process maximum.

### Reading results

- Overlapping `[min–max]` ranges are not a win.
- Treat differences under about 10% as noise on sub-millisecond rows.
- Caches count. happy-dom's near-zero `dom/selector-warm` time comes from its `querySelectorAll` cache.
- A bench win is not a suite win. Confirm it on a downstream suite before claiming one.

## Regression check

`pnpm bench:compare --base <checkout> --head <checkout>` compares two built checkouts of this repository
and exits 1 on a regression. CI runs it on pull requests
([bench.yml](../.github/workflows/bench.yml)).

- Compare two clean checkouts. The main working tree times about 10% differently from a fresh checkout
  of the same commit.
- A row regresses when the median paired head/base ratio for time or allocation exceeds 1.10
  (`--threshold`) and the medians also differ by more than 0.5 ms or 0.25 MB.
- Checkouts run from `dist/`, so rebuild after an edit.

The comments in [compare.ts](compare.ts) explain which rows are gated and when a row stops sampling early.

## Profiling real suites

Profile a downstream suite before optimizing. These workloads exaggerate the DOM's share: in Base UI,
Sentry and React Aria our code is roughly 6–12% of worker CPU, spread thinly. React, the project's own
code, the test runner and module loading are the rest.

```sh
# Vitest: one .cpuprofile per worker (Vitest kills workers before --cpu-prof can write)
node downstream/base-ui/run.ts --preset interactions --modes ctrl-dom-full --workers 4 --profile <dir>

# Jest: one worker, so there is one profile
NODE_OPTIONS=--cpu-prof node downstream/sentry/run.ts --preset perf --modes ctrl-dom-full --workers 1

# Vitest workers of the generated comparison suite
COMPARE_EXEC_ARGV="--cpu-prof --cpu-prof-dir=<dir>" node comparison/suite.ts
```

Two things are easy to misread. `--cpu-prof` makes V8 reject the compile cache, so startup looks slower
than it is. And React's own `Object.defineProperty` calls are charged to our wrappers in
[isolation.ts](../packages/dom/src/window/isolation.ts) and
[shared-accessors.ts](../packages/dom/src/window/shared-accessors.ts).

### V8 bailouts

`pnpm bench:deopts` fails when optimized code of ours keeps bailing out after warmup, and prints the code
at each site. One bailout per site is normal: V8 is learning a new shape. To see the whole stack of one,
run its worker directly from the repository root after building:

```sh
node --trace-deopt-verbose --trace-file-names --trace-opt --expose-gc \
  bench/worker.ts react/styled-form-rerender ctrl-dom-full 60 20 > /tmp/dom-deopt.log 2>&1
rg 'bailout \(kind:|;;; deoptimize at|reading input frame' /tmp/dom-deopt.log
```

`deoptimize at` starts at the failing expression and follows the inlining chain outward.
`reading input frame` lists the same frames in the opposite order. Group bailouts by the innermost
position and reason, and take timings from untraced runs.

## Worker startup

Vitest's default pool starts a process per test file, so every file pays this once. Approximate times
on an Apple M4 Max with the compile cache warm:

| step | ms |
| --- | ---: |
| import `@ctrl/dom` | 9 (19 without the cache) |
| install globals | 11, nearly all of it Node loading undici |
| create the window | 2 |
| import `react` and `react-dom/client` | 11 |
| import `@ctrl/dom/react`, `/user-event` and `/jest-dom` | 7 |
| first `render()` and `getByRole` | 6, mostly V8 compiling react-dom |

Loading undici early is deliberate. Its classes extend whatever `Event` is global when it first loads, so
a test's first `fetch()` would otherwise bind Node's `WebSocket` and `MessageEvent` to ours for the rest
of the process ([globals.ts](../packages/dom/src/window/globals.ts)).

These were measured and don't pay:

- **V8 startup snapshot.** Deserializing costs most of what it saves, CPU and wall time stay flat, and
  each worker uses 14–20 MB more. undici can't be included.
  `node bench/startup-snapshot.ts [--warm]` repeats the measurement.
- **`--min-semi-space-size=16`** in `execArgv` cuts about 6% of worker CPU but adds about 13 MB per worker
  with no wall-time gain. Set it if CPU matters more to you than memory.
- **Compile cache from process start.** Flat on `forks`, slower on vitest-pool-fastforks.
- **Other V8 flags** (`--single-threaded-gc`, `--max-lazy`, `--no-opt`, `--always-sparkplug`,
  `--no-lazy-feedback-allocation`): no suite-level gain.

## React's development build and V8

Three things React does in development shape our code:

- **An accessor per object.** React defines a `key` getter on the props of every keyed element and a
  `value` or `checked` accessor on every input and textarea, each with new closures. That pushes the
  objects into V8's dictionary mode and makes every later read slower.
  [shared-accessors.ts](../packages/dom/src/window/shared-accessors.ts) shares one pair instead. Bun is
  faster with React's own accessors, so it keeps them.
- **DevTools hooks.** React creates a task per element when `console.createTask` exists, which costs 9–13%
  of a React workload. Only Node's global console has it, so
  [devtools-console.ts](../packages/dom/src/window/devtools-console.ts) hides it when no debugger is
  attached.
- **Root listeners.** `createRoot` adds 142 listeners to each new container.
  `@ctrl/dom/react` reuses emptied containers so React can skip that.

## Known slow paths

Still worse than linear, or linear where an index could help:

- Removing the first child repeatedly after `childNodes` has been read. `children` is fine.
- Checking every radio in one very large group, or reading the validity of each while none is checked.
- Adding thousands of listeners of one type to one target, because each add scans for duplicates.
- Unmatched `.a ~ .b` and descendant selectors, which rescan siblings or ancestors per candidate, as
  browsers do. `.a ~ .b ~ .c` and descendant combinators split by `>`, `+` or `~` (`.a .b > .c .d`)
  multiply those scans, which browsers avoid.

## Already ruled out

Measured flat or slower, so don't retry without a new reason:

- Rounding or reusing `performance.now()` timestamps: fewer allocations, no faster suites.
- Caching `CSS.supports` results.
- Indexing 2,000 style accessors through a prototype-chain Proxy: it traps every new field store.
- Defining Document's hidden fields with one shared descriptor or one `Object.defineProperties` call.
- Renaming the bundles to `.mjs` to skip package.json lookups: about 0.3 ms per file.

## Files

```
run.ts                 runs workloads × configurations, writes results/
worker.ts              one sample in a fresh process
compare.ts             regression check between two checkouts (CI)
deopts.ts              fails when optimized code of ours keeps bailing out after warmup
startup-snapshot.ts    measures a V8 startup snapshot of the DOM bundle
lib/configs.ts         configurations: install DOM globals, load the testing stack
lib/report.ts          markdown and terminal tables
lib/stats.ts           median, quantiles, formatting
workloads/*.ts         startup, react and dom workloads
```

[comparison/](../comparison/README.md) generates the repository README's table from whole Vitest and Jest
runs. [downstream/](../downstream/README.md) runs real projects' suites.
