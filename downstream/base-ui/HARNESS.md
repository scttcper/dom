# Base UI downstream harness

What the Base UI runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`mui/base-ui`](https://github.com/mui/base-ui)'s `@base-ui/react` Vitest project:
real-world React components exercised through `@mui/internal-test-utils`, Testing Library and
user-event.

```sh
pnpm downstream:base-ui --preset interactions   # button/checkbox/radio/switch/tabs/select/menu/dialog/combobox/field/form/number-field/slider
node downstream/base-ui/run.ts --files packages/react/src/tabs/list/TabsList.test.tsx --modes ctrl-dom-full --grep "roving focus"
```

## Options

| option | purpose |
| --- | --- |
| `--workers N` | default: half the cores, at least 2 |
| `--cold` | disable Vitest's on-disk module cache, record every resolution and write to `output/<preset>-cold/` |
| `--shared-workers` | ctrl-dom-full with `ctrlDom({ sharedWorkers: true })` (`isolate: false`): an experiment, written to `output/<preset>-shared-workers/` |
| `--profile DIR` | a CPU profile of each ctrl-dom worker, from environment setup to teardown, in `DIR` (`profile-environment.ts`; Vitest ends its workers before `--cpu-prof` would write one); written to `output/<preset>-profile/` |

`CTRL_DOM_SENTRY_REPORTER=1` adds @ctrl/sentry-tests' runner (`@ctrl/sentry-tests/vitest-runner`)
and reporter (`@ctrl/sentry-tests/vitest`) in every mode
([its README](../../packages/sentry-tests/README.md#development)).

## Setup

- `--install` filters to `@base-ui/react...`, `@base-ui/utils...`, the root and `test/`. The source
  tests need no build.
- The wrapper config imports upstream's root and `packages/react` configs and adds
  `resolve.dedupe` for React, React DOM, their JSX runtimes and Vitest.
- Run with `VITEST_ENV=jsdom TZ=UTC` (upstream's `test:jsdom` script).
- Vitest 5's on-disk module cache embeds resolved import ids, so each mode gets its own cache
  directory (`node_modules/.vitest-cache-ctrl-dom/<mode>`). With the cache warm, the resolution
  guards see cache misses only; `--cold` records every import.

### Differences from what a user would write

- `environment: 'ctrl-dom'` in the ctrl-dom modes: upstream names jsdom, and the plugin only
  replaces an unset or `'ctrl-dom'` environment (a user would delete the line).
- `url: 'http://localhost'` (upstream's jsdom option) and a userAgent containing "jsdom", as
  plugin options (see Caveats). The probe checks the userAgent reached the window.
- ctrl-dom-full: `test.server.deps.inline: [/@mui\/internal-test-utils/]`. It imports
  `@testing-library/react/pure.js` and `user-event` itself; externalized, Node would load the stock
  packages next to it instead of going through the plugin's aliases. A Base UI user would need the
  same line.
- `--profile` points `environment` at `profile-environment.ts`, which runs the installed
  `@ctrl/dom/vitest-environment` with the plugin's options around the profiler.

## Caveats

- **userAgent contains "jsdom"** (`Mozilla/5.0 (darwin) ctrl-dom (jsdom-compatible headless)`).
  Base UI and `@mui/internal-test-utils` branch on `/jsdom/.test(navigator.userAgent)` to skip
  tests that need real layout and to install a `setTimeout`-based requestAnimationFrame
  (`test/setupVitest.ts`). With this UA both engines run the same tests and branches; the
  runner checks the discovered test sets match. It measures jsdom replacement, not a claim of
  browser-grade layout.
- Some upstream jsdom-only tests pin jsdom quirks rather than standards (e.g.
  `getViewportRect` expects `window.visualViewport === undefined`).
- `@mui/internal-test-utils` also uses stock `dom-accessibility-api` (its `toHaveAccessibleName`
  chai matcher) in every mode; that dependency is not substituted.
- **Peak RSS depends on Vitest's transform cache.** The figure is the largest single process.
  With the cache warm that is a worker. With the cache empty (`--cold`, or the first run after
  `--install` or `--latest`) it is the Vitest main process transforming upstream's files, which
  is larger for the ctrl-dom modes, while jsdom's workers stay its largest process either way. A
  baseline taken right after a pin bump therefore reads high for the ctrl-dom modes.
- **Shared workers**: the plugin refuses `sharedWorkers` without its Testing Library (stock
  `@testing-library/react` registers its cleanup for a worker's first file only), so
  `--shared-workers` applies to ctrl-dom-full with every shim; the other modes run as usual.
