# Sentry downstream harness

What the Sentry runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs [getsentry/sentry](https://github.com/getsentry/sentry)'s real frontend **Jest** suite:
unmodified specs, upstream `tests/js/setup.ts` + `setupFramework.ts` + `getsentry-test/setup`,
upstream Jest, SWC transform, workspace resolver, `moduleNameMapper` and patched jest-runtime +
jest-resolve.

```sh
pnpm downstream:sentry --preset perf --workers 4 --rounds 2   # fast A/B set (37 files): iterate on this, run --preset all for checkpoints
pnpm downstream:sentry --preset components                    # static/app/components/**
pnpm downstream:sentry --preset views                         # 9 representative static/app/views/** areas
node downstream/sentry/run.ts --files static/app/components/core/tabs/tabs.spec.tsx --modes ctrl-dom-full --grep overflow
```

## Options

| option | purpose |
| --- | --- |
| `--workers N` | default **6** in every mode |
| `--gc` | `--expose-gc` and a forced full GC before each per-file memory sample (clean leak signal; adds GC time to every mode alike); written to `output/<preset>-gc/` |
| `--shard i/n` | Jest `--shard`, to split `all` into sequential runs; written to `output/<preset>-shard<i>of<n>/` |
| `--modes ...,ctrl-dom-nohacks` | the experiment below, run only when named |

`CTRL_DOM_SENTRY_REPORTER=1` adds @ctrl/sentry-tests' Jest reporter and test runner
(`@ctrl/sentry-tests/jest`, `@ctrl/sentry-tests/jest-runner`) in every mode;
`packages/sentry-tests/scripts/relay-check.ts --run` runs a preset through Relay this way
([its README](../../packages/sentry-tests/README.md#development)).

## Setup

- `--install` runs the pnpm manifest.json names (upstream's package.json has none; it is what
  upstream's CI uses). No Python, backend or Docker.
- The installed packages link to the React and Jest that `tests/js` resolves, and the harness
  directory is `tests/js/.ctrl-dom-harness/`, next to upstream's own `jest-environment.cjs`.
- The wrapper config imports upstream's root `jest.config.mjs` and runs through upstream's own CLI
  (`tests/js/bin/test.mjs`: `NODE_ENV=test`, `TZ=America/New_York`) with `CI=true`, so upstream's
  CI-only owner-stack skip is active, as in their CI. `GITHUB_ACTIONS=true` turns off the limits that
  CLI puts on local runs (`scripts/jestLimits.js`: fewer workers than `--workers` asks for on machines
  with less memory, and a 2 GB heap per worker), which their CI does not have either. Upstream's `jestWorkspaceResolver.cjs` runs
  inside the harness's resolver.
- **Worker memory**: an identical measurement-only environment subclass in every mode
  (`harness/instrument.cjs`, writing `workers/<pid>.jsonl`) records, per test file, environment
  setup time (constructor + `setup()`) and the worker's RSS and heap after teardown. The report
  adds **memory growth per file per worker** (least-squares slope; `--gc` for post-GC heap).

## Modes

| mode | environment | Testing Library |
| --- | --- | --- |
| `jsdom` | upstream `tests/js/sentry-test/jest-environment.cjs` (`@sentry/jest-environment/jsdom` → jsdom 30, `--retain-maps-for-n-gc=0`), via `harness/env-jsdom.cjs` | stock (lockfile) |
| `ctrl-dom` | the installed `@ctrl/dom-jest-environment` wrapped like upstream wraps jsdom (`harness/env-ctrl-dom.cjs`): `@sentry/jest-environment`'s `createEnvironment({ baseEnvironment })`, `wrapWithStructuredClone`, the same V8 flag | stock |
| `ctrl-dom-full` | as ctrl-dom, plus `preset: "@ctrl/dom"` | ours |
| `ctrl-dom-nohacks` | as ctrl-dom-full | ours; **experiment**: `harness/nohacks.ts` runs after upstream setup and restores our `getComputedStyle`, real `@floating-ui/react-dom` (`jest.unmock`, verified), and our `IntersectionObserver`. Upstream's `matchMedia` stub stays: defined unconditionally, it replaces the jsdom profile's |

### Differences from what a user would write

- The environment is composed in `harness/env-ctrl-dom.cjs` because upstream composes jsdom the
  same way (and the harness adds the same measurement subclass to every mode).
- `transformIgnorePatterns` also skips `node_modules/.ctrl-dom/`: upstream's pattern skips
  `node_modules/.pnpm/`, where a pnpm install of @ctrl/dom would land; without it SWC would
  recompile our bundles.
- `testEnvironmentOptions`: `compat: "jsdom"` (Sentry's environment is built on jsdom 27+) and `dsn: false`.
- There is no adapter bridge: Sentry's `setWindowLocation()` calls jsdom's `reconfigure({url})`
  through `global.jsdom`, which `@sentry/jest-environment` copies from the environment's
  `dom.reconfigure`, as it does for jsdom.

## Sentry's jsdom speed hacks and test infrastructure

| upstream (tests/js/setup.ts, jest-environment.cjs) | why upstream has it | on our stack |
| --- | --- | --- |
| `window.getComputedStyle = el => el.style` | "The full jsdom CSS cascade is too slow, especially for dropdown positioning" | ctrl-dom-nohacks restores our real cascade; some tests depend on the hack (TRIAGE.md) |
| `jest.mock('@floating-ui/react-dom')` (no geometry) | jsdom has no layout; skips Floating UI work + React updates | ctrl-dom-nohacks unmocks it |
| `matchMedia` stub (`matches: false`) | jsdom has no matchMedia | kept: defined unconditionally, it replaces the jsdom profile's |
| `IntersectionObserver` class | jsdom has none | unnecessary: @ctrl/dom provides an inert one |
| `ResizeObserver = MockResizeObserver` | jsdom has none; tests drive it with `triggerResizeObservers()` | still needed as **test infrastructure** (ours never fires callbacks) |
| `SVGElement.prototype.getTotalLength ??=`, `HTMLElement.prototype.setPointerCapture ??=` | jsdom lacks them | `??=` no-ops when present |
| `setImmediate`/`structuredClone` fallbacks, `TextEncoder/Decoder` | jsdom env lacks them | `setImmediate` needed (@ctrl/dom-jest-environment leaves it out too), the rest unnecessary |
| `crypto.subtle` from `node:crypto` | jsdom lacks subtle | still assigned by upstream; harmless |
| `--retain-maps-for-n-gc=0` | optimized code keeps jsdom windows alive between files | kept in ctrl-dom modes (any per-file vm context is affected) |
| React owner-stack skip (CI only) | test CPU | engine-independent; active in every mode (`CI=true`) |
| lodash `debounce` / Pacer / framer-motion `skipAnimations` mocks | determinism + speed | engine-independent; kept |

## Caveats

- Two runs at once share `checkout/node_modules/.ctrl-dom/`, which each run reinstalls: do not
  overlap them.
- Wall time depends on the worker count and machine load: compare modes from one interleaved
  run with equal workers, and treat CPU as the steadier signal.
- Wall time drops more than CPU on @ctrl/dom because the environment's virtual clock skips idle
  time: a test waiting on a timer (a `findBy` timeout, a debounce) jumps ahead instead of sleeping.
- A mode's first run after its Jest cache is cleared is slower (transforms); compare warm runs.
- Peak tree RSS is the noisiest column: it depends on when the workers happen to collect garbage.
