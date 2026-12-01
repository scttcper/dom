# TanStack Query downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs the unmodified upstream [`TanStack/query`](https://github.com/TanStack/query) Vitest projects
of the React adapter packages (`react-query`, `react-query-persist-client`,
`react-query-devtools`: 28 files) on three stacks and compares each with the jsdom baseline. The
ctrl-dom modes use the published `@ctrl/dom`, built by `pnpm build` and installed into the
checkout, configured as its README tells users to. Our TypeScript sources are never loaded.

| mode | DOM | Testing Library |
| --- | --- | --- |
| `jsdom` | jsdom 27 (upstream configs, unchanged) | stock, from upstream's lockfile |
| `ctrl-dom` | `@ctrl/dom` via `ctrlDom({ testingLibrary: false })` | stock, from upstream's lockfile |
| `ctrl-dom-full` | `@ctrl/dom` via `ctrlDom()` | ours: the plugin's aliases send `@testing-library/{react,dom,user-event,jest-dom}` (+ subpaths) to `@ctrl/dom/*` |

## Why TanStack Query

The other downstream suites are component libraries (Radix, Base UI, React Aria) and an app
(Sentry). TanStack Query is the most used React data-fetching library and its tests are about
asynchrony: fake timers (`vi.advanceTimersByTimeAsync`), Suspense, transitions, error boundaries,
`act`-wrapped notification batching, hydration and persisters. Upstream uses Vitest 5, jsdom and
stock Testing Library with pnpm; packages resolve each other's `src/` through an export condition,
so no build is needed. `react-query-next-experimental` has no tests.

## Run

```bash
node downstream/tanstack-query/run.ts --install            # first time: clone the pinned commit, frozen install, smoke preset
node downstream/tanstack-query/run.ts --preset all         # the three projects
node downstream/tanstack-query/run.ts --files packages/react-query/src/__tests__/useQuery.test.tsx --modes ctrl-dom-full --grep 'should retry'
node downstream/track.ts --suites tanstack-query           # compare the latest run with downstream/baseline.json
```

| flag | meaning |
| --- | --- |
| `--preset smoke\|all` | `smoke` (default): four files; `all`: every file of the three projects |
| `--files a,b` | checkout-relative test paths instead of a preset |
| `--modes jsdom,ctrl-dom,ctrl-dom-full` | modes to run (default: all three) |
| `--workers N` | `--maxWorkers` for every mode (default `min(4, cores)`) |
| `--rounds N` | interleave the modes N times; median wall and RSS, tests that change status between rounds are listed |
| `--grep PATTERN` | Vitest `--testNamePattern` |
| `--latest` | upstream `main` instead of the pinned commit |
| `--install` | run upstream's frozen install |
| `--checkout PATH` | upstream checkout location (default `checkout/`) |
| `--shims react,dom,user-event,jest-dom` | ctrl-dom-full with a subset: `ctrlDom({ testingLibrary: false, compileCache: true })` plus aliases for the named packages only |
| `--no-build` | install what `release/` already holds instead of running `pnpm build` |
| `--no-report` | skip `results/<date>-<preset>.md` |

## How it works

- `manifest.json` pins the commit. The runner mirrors it into gitignored `checkout/` (shallow,
  detached) and refuses to run if tracked upstream files are modified.
- `--install` runs upstream's exact pnpm (its `packageManager` field) with
  `--frozen-lockfile --ignore-scripts`, filtered to the root and `{./packages/<tested>}...` (no
  examples, integrations or other frameworks).
- When a ctrl-dom mode runs, the runner runs `pnpm build` and installs `release/ctrl-dom` into
  `checkout/node_modules` through `../release.ts` (a copy under `node_modules/.ctrl-dom` with
  `node_modules/@ctrl/dom` linked to it). Its React, React DOM and Vitest are the ones
  `packages/react-query` resolves, so the other two packages, which depend on `react` only, get
  the same React DOM.
- Per mode it writes `checkout/.ctrl-dom-harness/<mode>.config.mts` (deleted afterwards). The
  config lives inside the checkout so Vitest's config loader resolves upstream's `vitest` and
  `vite`. It imports each package's own `vite.config.ts`, merges in the `ctrlDom()` plugin from
  `@ctrl/dom/vitest` and `resolve.dedupe` for React and Vitest, anchors `dir` and `setupFiles` to
  the package, and runs the three as one Vitest `projects` run. Filters are passed as absolute
  paths because each project matches them against its own `src/`.
- Differences from what a user would write: `typecheck.enabled` and CI coverage are off in every
  mode (type tests never touch the DOM). The ctrl-dom modes set `environment: 'ctrl-dom'`, since
  upstream names jsdom and the plugin only replaces an unset environment (a user would delete the
  line). ctrl-dom-full inlines `@testing-library/react-render-stream`, so its own imports of
  `@testing-library/react|dom` go through the aliases instead of loading the stock packages next
  to ours.
- Vitest runs with this process's Node (26), not the checkout's `.nvmrc` (24), with `TZ=UTC` and
  `CI` unset (upstream's configs turn coverage on under CI).

## Startup costs (read before comparing modes)

The tests themselves are fast, so per-file loading decides the wall time.

- Every mode loads jsdom: `@testing-library/react-render-stream`, which react-query's
  `test-setup.ts` imports in every file, imports its own jsdom statically.
- `ctrlDom()` turns on Node's compile cache only with our Testing Library. With stock Testing
  Library it measured slower with the cache than without, so the plugin leaves it off there.

## Guards (every run; any failure makes the exit code 1)

- One `react` module id and one `react-dom` copy (inside the checkout) per mode, from the
  resolution records (`output/<mode>/resolutions.jsonl`). react-dom matters here because two of
  the packages depend on `react` only (TRIAGE.md).
- Nothing resolves into this repository outside the checkout: no source or build of ours is
  loaded other than the installed copy.
- A setup-file probe per test file (`output/<mode>/environments.jsonl`): jsdom mode is jsdom; in
  the ctrl-dom modes `@ctrl/dom` resolves to the installed copy and the test realm runs on the
  environment's DOM instance.
- ctrl-dom-full: each aliased specifier is the same module as its `@ctrl/dom/*` target, and no
  import (other than of the render-stream add-on) resolves into a stock
  `@testing-library/{react,dom,user-event,jest-dom}` package.
- Discovered test counts equal jsdom's, and the jsdom baseline must exit 0.

## Output

- `output/<mode>/` (gitignored): Vitest JSON report, log, `summary.json`, resolution and
  environment records.
- `results/<date>-<preset>.md` (gitignored): per-mode counts, wall, peak RSS, tests that pass on
  jsdom but fail on ctrl-dom, failures by file and error signature.
- `TRIAGE.md`: what differs and why.
