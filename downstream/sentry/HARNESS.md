# Sentry downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs [getsentry/sentry](https://github.com/getsentry/sentry)'s real frontend **Jest** suite
(unmodified specs, upstream `tests/js/setup.ts` + `setupFramework.ts` + `getsentry-test/setup`,
upstream Jest / SWC transform / workspace resolver / moduleNameMapper / patched jest-runtime +
jest-resolve) on our stack, and compares it with Sentry's own jsdom setup. Prior art:
`~/gh/vibedom/downstream/sentry` (the author's earlier Jest adapter).

## Run

```sh
pnpm downstream:sentry --install             # first time: clone the pinned commit + frozen install
pnpm downstream:sentry --preset perf --modes jsdom,ctrl-dom,ctrl-dom-full --workers 4 --repeat 2
                                             # fast A/B set (39 files): iterate on this, run --preset all for checkpoints
pnpm downstream:sentry --preset smoke        # 15 component-heavy files (the default preset), all four modes
pnpm downstream:sentry --preset components   # static/app/components/**
pnpm downstream:sentry --preset views        # 9 representative static/app/views/** areas
pnpm downstream:sentry --preset all          # every spec of upstream's root config: what downstream/baseline.json tracks
node downstream/sentry/run.ts --files static/app/components/core/tabs/tabs.spec.tsx --modes ctrl-dom-full --grep overflow
```

| option | purpose |
| --- | --- |
| `--preset smoke\|perf\|components\|views\|all`, `--files a,b` | selection (paths or directories, relative to the checkout) |
| `--modes jsdom,ctrl-dom,ctrl-dom-full,ctrl-dom-nohacks` | modes, in order (default these four; jsdom first is the baseline) |
| `--no-build` | install what `release/` already holds instead of running `pnpm build` first |
| `--workers N` | Jest `--maxWorkers`, identical for every mode (default **6**, so runs from other agents sharing the machine do not skew comparisons) |
| `--repeat N` | run every mode N times, **interleaved** (jsdom, ctrl-dom, …, jsdom, …); timings are medians |
| `--gc` | `--expose-gc` and a forced full GC before each per-file memory sample (clean leak signal; adds GC time to every mode alike) |
| `--shard i/n` | Jest `--shard` (split `all` into sequential runs) |
| `--shims react,dom,user-event,jest-dom` | ctrl-dom-full: substitute only some Testing Library packages (bisecting): the preset's `moduleNameMapper` entries for those, instead of `preset: "@ctrl/dom"` |
| `--grep`, `--label`, `--no-report` | Jest `--testNamePattern`; output and report name; skip the markdown report |
| `--install`, `--latest`, `--checkout DIR` | frozen install; move to upstream master (reports flag it); use another checkout directory |
| `--triage` | labels the report `-triage`; it applies no workarounds, since every blocker it worked around is fixed |
| `--scratch DIR` | run ad-hoc `*.spec.tsx` experiments from DIR (resolved as if in `tests/js`); never used for results |

`CTRL_DOM_SENTRY_REPORTER=1` installs @ctrl/sentry-tests in the checkout too and adds its Jest
reporter and test runner by name (`@ctrl/sentry-tests/jest`, `@ctrl/sentry-tests/jest-runner`) in
every mode, sending to `SENTRY_DSN` / `SENTRY_SPOTLIGHT`; `packages/sentry-tests/scripts/relay-check.ts --run`
runs a preset through Relay this way ([its README](../../packages/sentry-tests/README.md#development)).

## What it does

1. **Mirror**: `checkout/` (gitignored) is a shallow clone of `manifest.json`'s pinned commit. The
   runner refuses to run when upstream tracked files are modified. Dependencies come from
   upstream's frozen lockfile with upstream's exact pnpm (`npx pnpm@<manifest version> install
   --frozen-lockfile --ignore-scripts`; no Python/backend/Docker).
2. **Install @ctrl/dom as users get it** (any ctrl-dom mode): `pnpm build` (skip with
   `--no-build`), then `downstream/release.ts` copies the published `@ctrl/dom` and
   `@ctrl/dom-jest-environment` (plus `@ctrl/sentry-tests` with `CTRL_DOM_SENTRY_REPORTER=1`) into
   `checkout/node_modules/.ctrl-dom/`, linked as `node_modules/@ctrl/*`, with their React, react-dom
   and Jest packages linked to the copies Sentry's `tests/js` resolves. Nothing loads from this
   repository's `packages/` or `release/`: the environment runs its bundle, Testing Library its
   CommonJS bundles, and `@ctrl/dom` / `@ctrl/dom/internal` resolve to the package's bridges, which
   hand every importer the environment's DOM. The copy is made once, before the first mode, so
   work on our sources during a run does not change what it measures. The report names the
   commit the bundles were built from.
3. **Wrap, don't edit**: `harness/jest.config.mjs` imports upstream's root `jest.config.mjs`
   (`createJestConfig()`) and changes only, per mode: `testEnvironment`, `preset: "@ctrl/dom"`
   (ctrl-dom-full, ctrl-dom-nohacks), `resolver` (`harness/resolver.cjs`, a delegate to upstream's
   `jestWorkspaceResolver.cjs`), a first `setupFiles` entry (`harness/stash.cjs`), a first
   `setupFilesAfterEnv` entry (`harness/probe.cjs`), a `transformIgnorePatterns` entry for
   `node_modules/.ctrl-dom/` (upstream's pattern skips `node_modules/.pnpm/`, where a pnpm install
   of @ctrl/dom would land; without it SWC would recompile our bundles), a per-mode
   `cacheDirectory`, `compat: "jsdom-30"` and `dsn: false`. It runs through upstream's own CLI
   (`tests/js/bin/test.mjs`: `NODE_ENV=test`, `TZ=America/New_York`) with `CI=true --ci` (so
   upstream's CI-only owner-stack skip is active, as in their CI) under `/usr/bin/time -l`.
4. **Guards** (per test file, written to `output/<label>/<mode>/environments.jsonl`; the file
   fails if a guard fails): jsdom mode runs jsdom; in ctrl-dom modes the checkout resolves
   `@ctrl/dom` to the installed package, and there is one `@ctrl/dom` instance (the environment's
   window, the test registry's `require('@ctrl/dom')` and `globalThis.Node` are the same objects);
   ctrl-dom-full resolves every `@testing-library/*` to the installed package's bundles.
   `harness/env-ctrl-dom.cjs` fails the environment if anything it loads (the environment,
   @ctrl/dom, Jest's packages) comes from this repository instead of the checkout.
   `resolutions.jsonl` records how `react`/`react-dom`/`@testing-library/*`/`@ctrl/dom` resolve and
   every module resolved into this repository outside the checkout; the run fails when there is
   more than one React, any such workspace load, or (ctrl-dom-full) a stock Testing Library
   package for a substituted name.
5. **Measure**: wall time; total CPU (user+sys of Jest and its reaped workers, `time -l`); peak
   **tree** RSS (sum over Jest + workers, `ps` every 500 ms) and peak single-process RSS; per test
   file, from an identical measurement-only environment subclass in every mode
   (`harness/instrument.cjs` → `workers/<pid>.jsonl`): environment setup time (constructor +
   `setup()`), and the worker's RSS / heap after teardown, giving **memory growth per file per
   worker** (least-squares slope; `--gc` for post-GC heap).
6. **Report**: `results/<date>-<label>.md`, raw Jest JSON/logs/samples in `output/<label>/`
   (both gitignored). Exit code is non-zero when a report or guard records are missing, a
   resolution guard failed, or the discovered test set differs from jsdom.

## Modes

| mode | environment | Testing Library | Sentry's jsdom hacks |
| --- | --- | --- | --- |
| `jsdom` | upstream `tests/js/sentry-test/jest-environment.cjs` (`@sentry/jest-environment/jsdom` → jsdom 30, `--retain-maps-for-n-gc=0`), via `harness/env-jsdom.cjs` | stock (lockfile) | active |
| `ctrl-dom` | the installed `@ctrl/dom-jest-environment` (what `preset: "@ctrl/dom"` names), resolved from the checkout and wrapped like upstream wraps jsdom (`harness/env-ctrl-dom.cjs`): `@sentry/jest-environment`'s `createEnvironment({baseEnvironment})`, `wrapWithStructuredClone`, same V8 flag; `testEnvironmentOptions.compat: "jsdom-30"` | stock | active |
| `ctrl-dom-full` | as ctrl-dom | `preset: "@ctrl/dom"`: its `moduleNameMapper` sends `@testing-library/react` (+`/pure`, `/dont-cleanup-after-each`), `/dom`, `/user-event`, `/jest-dom` (+`/matchers`, `/jest-globals`) to the installed package's `dist/*/*.cjs`; their own `@ctrl/dom/*` imports resolve through its `exports` | active |
| `ctrl-dom-nohacks` | as ctrl-dom | as ctrl-dom-full | **experiment**: `harness/nohacks.ts` runs after upstream setup and restores our `getComputedStyle`, real `@floating-ui/react-dom` (`jest.unmock`, verified), and our `IntersectionObserver`. Upstream's `matchMedia` stub stays: the jsdom-30 profile exposes no `matchMedia` of ours |

Where the ctrl-dom modes differ from a user's plain `preset: "@ctrl/dom"` /
`testEnvironment: "@ctrl/dom-jest-environment"` config, and why: the environment is composed in
`harness/env-ctrl-dom.cjs` because upstream composes jsdom the same way (and the harness adds the
same measurement subclass to every mode); `transformIgnorePatterns` covers `node_modules/.ctrl-dom/`
because the release is installed there instead of `node_modules/.pnpm/`; `compat: "jsdom-30"`
matches Sentry's jsdom 30. There is no adapter bridge: Sentry's `setWindowLocation()` calls
jsdom's `reconfigure({url})` through `global.jsdom`, which `@sentry/jest-environment` copies from
the environment's `dom.reconfigure`, as it does for jsdom.

## Sentry's jsdom speed hacks and test infrastructure

| upstream (tests/js/setup.ts, jest-environment.cjs) | why upstream has it | on our stack |
| --- | --- | --- |
| `window.getComputedStyle = el => el.style` | "The full jsdom CSS cascade is too slow, especially for dropdown positioning" | ctrl-dom-nohacks restores our real cascade; some tests depend on the hack (TRIAGE.md) |
| `jest.mock('@floating-ui/react-dom')` (no geometry) | jsdom has no layout; skips Floating UI work + React updates | ctrl-dom-nohacks unmocks it |
| `matchMedia` stub (`matches: false`) | jsdom has no matchMedia | still needed: the jsdom-30 profile exposes none |
| `IntersectionObserver` class | jsdom has none | unnecessary: @ctrl/dom provides an inert one |
| `ResizeObserver = MockResizeObserver` | jsdom has none; tests drive it with `triggerResizeObservers()` | still needed as **test infrastructure** (ours never fires callbacks) |
| `SVGElement.prototype.getTotalLength ??=`, `HTMLElement.prototype.setPointerCapture ??=` | jsdom lacks them | `??=` no-ops when present |
| `setImmediate`/`structuredClone` fallbacks, `TextEncoder/Decoder` | jsdom env lacks them | unnecessary (Node globals are present in @ctrl/dom-jest-environment) |
| `crypto.subtle` from `node:crypto` | jsdom lacks subtle | still assigned by upstream; harmless |
| `--retain-maps-for-n-gc=0` | optimized code keeps jsdom windows alive between files | kept in ctrl-dom modes (any per-file vm context is affected) |
| React owner-stack skip (CI only) | test CPU | engine-independent; active in every mode (`CI=true`) |
| lodash `debounce` / Pacer / framer-motion `skipAnimations` mocks | determinism + speed | engine-independent; kept |

## Caveats

- The installed copy is fixed for the whole run, but `pnpm build` packs whatever the working tree
  holds when the run starts, uncommitted work by other agents included (the report says "plus
  uncommitted changes"). Two runs at once share `checkout/node_modules/.ctrl-dom/`, which each
  run reinstalls: do not overlap them.
- Wall time depends on the worker count and machine load: compare modes from one interleaved
  run with equal workers, and treat CPU as the steadier signal.
- Wall time drops more than CPU on @ctrl/dom because the environment's virtual clock skips idle
  time: a test waiting on a timer (a `findBy` timeout, a debounce) jumps ahead instead of sleeping.
- A mode's first run after its Jest cache is cleared is slower (transforms); compare warm runs.
- Peak tree RSS is the noisiest column: it depends on when the workers happen to collect garbage.
