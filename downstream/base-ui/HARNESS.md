# Base UI downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs the **unmodified** upstream [`mui/base-ui`](https://github.com/mui/base-ui) `@base-ui/react`
Vitest suite (real-world React components exercised through `@mui/internal-test-utils`, Testing
Library and user-event) on our stack, and compares it with the upstream jsdom baseline. The
ctrl-dom modes use the published `@ctrl/dom`, built by `pnpm build` and installed into the checkout
by `../release.ts`, configured as its README tells users to: never our TypeScript sources, and no
warm-up rounds. Methodology follows the author's earlier runner (`~/gh/vibedom/downstream/base-ui`).

## Run

```sh
pnpm downstream:base-ui --install                 # first time: clone + install upstream deps, run smoke
pnpm downstream:base-ui --preset interactions     # button/checkbox/radio/switch/tabs/select/menu/dialog/combobox/field/form/number-field/slider
pnpm downstream:base-ui --preset all              # whole @base-ui/react project
node downstream/base-ui/run.ts --files packages/react/src/tabs/list/TabsList.test.tsx --modes ctrl-dom-full --grep "roving focus"
```

| option | purpose |
| --- | --- |
| `--preset smoke\|interactions\|all`, `--files a,b` | what to run (smoke: Button, CheckboxRoot, TabsRoot, SelectRoot, FieldRoot, Form) |
| `--modes jsdom,ctrl-dom,ctrl-dom-full` | which modes (default all three, jsdom first so ctrl-dom modes are compared with it) |
| `--install` | install upstream's frozen lockfile with upstream's exact `packageManager` pnpm (`npx pnpm@<ver>`), lifecycle scripts off, filtered to `@base-ui/react...`, `@base-ui/utils...`, the root and `test/` |
| `--latest` | move the checkout to upstream `master` (detached; refuses tracked local changes); reports flag the difference from the pin |
| `--workers N` | Vitest `--maxWorkers`, identical for every mode (default: half the cores, at least 2) |
| `--checkout PATH` | use another checkout directory (default `checkout/`) |
| `--grep PATTERN` | Vitest `--testNamePattern` |
| `--shims react,dom,user-event,jest-dom` | ctrl-dom-full: substitute only some of our packages (bisect a failure to one package): `ctrlDom({ testingLibrary: false, compileCache: true, url, userAgent })` plus aliases for those packages only; the stock packages left in place are inlined so they bind to the chosen `@testing-library/dom` |
| `--cold` | disable Vitest's on-disk module cache (every resolve receipt is recorded; slower) |
| `--triage` | apply the workarounds in `ctrl-dom-environment.ts` (workarounds for blockers already filed in `TRIAGE.md`) to see the failures behind them. Reports are written as `results/<date>-<preset>-triage.md` and labelled; they are **not** compatibility results |
| `--no-build` | install what `release/` already holds instead of running `pnpm build` first |
| `--no-report` | skip `results/*.md` (raw output is still written) |

`CTRL_DOM_VITEST_ARGS` appends Vitest CLI arguments (space-separated). `CTRL_DOM_DOWNSTREAM_PROFILE=dir`
writes a CPU profile per worker (ctrl-dom modes), from environment setup to teardown, into `dir`:
Vitest ends its workers before `--cpu-prof` would write one. Like `--triage`, it runs the
environment through `ctrl-dom-environment.ts`, which turns the plugin's warm workers off.

`CTRL_DOM_SHARED_WORKERS=1` runs the ctrl-dom modes with `ctrlDom({ sharedWorkers: true })`
(`isolate: false`, its setup file first): an experiment, not what the tracked results run. The
plugin refuses the option without its Testing Library, so ctrl-dom (and a `--shims` subset) gets
the same setup by hand: `isolate: false`, `@ctrl/dom/vitest-environment/shared-workers` first and
inlined, and `CTRL_DOM_SHARED_WORKERS_END=0` because upstream's `sequence.hooks` is `list`. Base UI
does not need the stock Testing Library cleanup the plugin guards against: `test/setupVitest.ts`
calls `@mui/internal-test-utils`' `setupVitest()`, which registers `cleanup` in every file.

`CTRL_DOM_SENTRY_REPORTER=1` installs the published `@ctrl/sentry-tests` next to `@ctrl/dom` and adds
its runner (`@ctrl/sentry-tests/vitest-runner`) and Vitest reporter (`@ctrl/sentry-tests/vitest`)
in every mode, sending to `SENTRY_DSN` / `SENTRY_SPOTLIGHT`
([its README](../../packages/sentry-tests/README.md#development)); with neither set, nothing is sent.

## What it does

1. **Mirror**: `checkout/` (gitignored) is a shallow clone of `manifest.json`'s pinned commit
   (`git fetch --depth 1 <commit>` + detached checkout). The runner refuses to run when upstream
   tracked files are modified, so results always describe the unmodified suite. The checkout is
   its own pnpm workspace; every command runs inside it, never through our workspace.
2. **Install @ctrl/dom**: when a ctrl-dom mode runs, it runs `pnpm build` (skip with
   `--no-build`) and installs `release/ctrl-dom` into `checkout/node_modules`
   (`../release.ts`: a copy under `node_modules/.ctrl-dom` with `node_modules/@ctrl/dom` linked to
   it), its React, React DOM and Vitest linked to the ones `packages/react` resolves.
3. **Wrap, don't edit**: per mode it generates `checkout/.ctrl-dom-harness/<mode>.config.mts`
   (untracked, deleted after the run; inside the checkout so Vitest's config loader resolves
   upstream's own Vitest/Vite/plugins and the installed `@ctrl/dom`). It imports upstream's root
   and `packages/react` configs and `mergeConfig`s:
   - the `ctrlDom()` plugin from `@ctrl/dom/vitest` with upstream's `url` and the userAgent below:
     `ctrlDom({ testingLibrary: false, url, userAgent })` for ctrl-dom, `ctrlDom({ url, userAgent })`
     for ctrl-dom-full;
   - `resolve.dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime',
     'react-dom/client', 'vitest']` (one React, one Vitest);
   - a Vite plugin that records how `react`, `react-dom`, `vitest`, `@testing-library/*` and
     `@ctrl/*` imports resolve, after Vite's aliases (`output/<mode>/resolutions.jsonl`), and an
     identity-probe setup file that runs first in every test file and fails the file if the wrong
     DOM or Testing Library is loaded (`output/<mode>/environments.jsonl`; see Guards).
   - Vitest 5's on-disk module cache embeds resolved import ids, so each mode gets its own cache
     directory (`node_modules/.vitest-cache-ctrl-dom/<mode>`). Its key covers the resolve config
     and plugin names, so a changed setup never reuses another's transforms.
4. **Run** `node node_modules/vitest/vitest.mjs run --project @base-ui/react ...` under
   `/usr/bin/time -l` with `VITEST_ENV=jsdom TZ=UTC` (upstream's `test:jsdom` script), JSON +
   default reporters.
5. **Report**: old `output/<mode>/` is deleted first (stale JSON can't masquerade as passes).
   `results/<date>-<preset>.md` has per-mode counts, wall time, peak RSS (max RSS of Vitest and the
   workers it reaps, from `time -l`), the tests that pass on jsdom but fail on each ctrl-dom mode,
   missing/added/newly-skipped tests vs jsdom, and failures grouped by component and by error
   signature, and names the installed package (`describeRelease()`), the plugin setup and the guard
   results.

### Differences from what a user would write

- `environment: 'ctrl-dom'` in the ctrl-dom modes: upstream names jsdom, and the plugin only
  replaces an unset or `'ctrl-dom'` environment (a user would delete the line).
- `url: 'http://localhost'` (upstream's jsdom option) and a userAgent containing "jsdom", as plugin
  options (see Caveats).
- ctrl-dom-full: `test.server.deps.inline: [/@mui\/internal-test-utils/]`. It imports
  `@testing-library/react/pure.js` and `user-event` itself; externalized, Node would load the stock
  packages next to it instead of going through the plugin's aliases. A Base UI user would need the
  same line.
- `--triage` and `CTRL_DOM_DOWNSTREAM_PROFILE` set `environment` to `ctrl-dom-environment.ts`
  instead (below).

### Guards (any failure makes the exit code 1)

- one `react` module id per mode (`resolutions.jsonl`);
- nothing resolves into this repository outside the checkout (no source or build of ours is loaded
  other than the installed copy);
- the probe, per test file: jsdom mode is jsdom; in the ctrl-dom modes `@ctrl/dom` resolves to the
  installed copy, the userAgent option reached the window, and the test realm runs on the
  environment's DOM instance (the environment published its modules, `document instanceof
  Document` and `globalThis.Node` are the classes `import('@ctrl/dom')` returns);
- ctrl-dom-full: each aliased specifier (`@testing-library/react`, `/pure`, `/pure.js`, `dom`,
  `user-event`, `jest-dom/matchers`, `jest-dom/vitest`) is the same module as its `@ctrl/dom/*`
  target, and no import resolved into a stock `@testing-library/{react,dom,user-event,jest-dom}`
  package;
- every mode that ran test files wrote probe records; a JSON report exists; the jsdom baseline
  exits 0; the discovered test set equals jsdom's.

The resolution guards see the imports Vite resolves: with the module cache warm, only cache
misses. `--cold` records every import.

## Modes

| mode | DOM environment | Testing Library packages |
| --- | --- | --- |
| `jsdom` | upstream's own config, unchanged (`jsdom` 27 with `pretendToBeVisual`, `url: http://localhost`) | stock, from upstream's lockfile |
| `ctrl-dom` | the published `@ctrl/dom` via `ctrlDom({ testingLibrary: false, url, userAgent })` | stock, from upstream's lockfile |
| `ctrl-dom-full` | the published `@ctrl/dom` via `ctrlDom({ url, userAgent })` | ours: the plugin's aliases send `@testing-library/{react,dom,user-event,jest-dom}` (+ subpaths) to `@ctrl/dom/*` |

`ctrl-dom-environment.ts` is used only by `--triage` and `CTRL_DOM_DOWNSTREAM_PROFILE`. The runner
copies it into `checkout/.ctrl-dom-harness/`, so its import of `@ctrl/dom/vitest-environment`
resolves to the installed package, and points `test.environment` at the copy (the plugin leaves an
environment it does not own alone, and still passes its options). It runs that environment with
the plugin's options, so the window, the virtual clock (idle time skipping) and error forwarding
are what users get, and adds the triage shims, the per-worker CPU profile, and
`globalThis.__ctrlDomDownstream` (the probe checks the test realm runs on the window it created and
records which shims patched anything). The plugin's warm workers are off under it.

## Caveats

- **userAgent contains "jsdom"** (`Mozilla/5.0 (darwin) ctrl-dom (jsdom-compatible headless)`).
  Base UI and `@mui/internal-test-utils` branch on `/jsdom/.test(navigator.userAgent)` to skip
  tests that need real layout and to install a `setTimeout`-based requestAnimationFrame
  (`test/setupVitest.ts`). With this UA both engines run the same tests and branches; the
  runner checks identical discovered/skipped sets. It measures jsdom replacement, not a claim of
  browser-grade layout.
- Some upstream jsdom-only tests pin jsdom quirks rather than standards (e.g.
  `getViewportRect` expects `window.visualViewport === undefined`).
- `@mui/internal-test-utils` also uses stock `dom-accessibility-api` (its `toHaveAccessibleName`
  chai matcher) in every mode; that dependency is not substituted.
- The installed copy is what `release/` held when the run started (after `pnpm build`, unless
  `--no-build`), so source edits made during a run do not reach it.
- **Peak RSS depends on Vitest's transform cache.** The figure is the largest single process.
  With the cache warm that is a worker. With the cache empty (`--cold`, or the first run after
  `--install` or `--latest`) it is the Vitest main process transforming upstream's files, which
  is larger for the ctrl-dom modes, while jsdom's workers stay its largest process either way. A
  baseline taken right after a pin bump therefore reads high for the ctrl-dom modes.
- Wall times are diagnostics on a shared machine (other agents run tests concurrently), not
  controlled benchmarks; use `bench/` for performance claims.

## Repros

`repros/*.test.ts` are minimal differential repros, one per failure cluster found on this suite
(same scenario on jsdom and on `@ctrl/dom`, through `repros/engines.ts`). A new repro fails on
`@ctrl/dom` until the owning area fixes it; fixed ones stay as regression guards (listed in
[TRIAGE.md](TRIAGE.md)).

```sh
pnpm vitest run --config downstream/vitest.config.ts
```

They are not in the root `vitest.config.ts` projects list, because an open repro fails by design.
