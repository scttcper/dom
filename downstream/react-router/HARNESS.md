# React Router downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

`run.ts` runs the unmodified upstream [`remix-run/react-router`](https://github.com/remix-run/react-router) Jest project of `packages/react-router` (route matching, data routers, `<Link>`/`<Form>` navigation through `window.history`, fetchers, `useSubmit`/FormData, scroll restoration, SSR helpers) on three stacks and compares each with the jsdom baseline. The ctrl-dom modes use the published `@ctrl/dom` and `@ctrl/dom-jest-environment`, built by `pnpm build` and installed into the checkout by `../release.ts`, configured as their README tells Jest users to. They never load our TypeScript sources or per-package dists.

| mode | environment | Testing Library |
| --- | --- | --- |
| `jsdom` | jest-environment-jsdom 30 (upstream config, unchanged) | stock, from upstream's lockfile |
| `ctrl-dom` | `testEnvironment: "@ctrl/dom-jest-environment"` (default options) | stock, from upstream's lockfile |
| `ctrl-dom-full` | `preset: "@ctrl/dom"` | ours: the preset maps `@testing-library/{react,dom,user-event,jest-dom}` to `@ctrl/dom`'s bundles; setup file `@ctrl/dom/jest-dom` |

## Why React Router

Routing is what none of the other suites exercise: history (`pushState`, hash routing), link click interception, form submission with submitters, `Request`/`FormData` round trips, and `AbortSignal`s. It is also the only suite whose Jest runs in **native ESM mode** (`node --experimental-vm-modules`, ESM config and test files, a setup file with top-level `await`), so it loads @ctrl/dom-jest-environment and our bundles through Jest's vm-modules path, where the plain preset falls short (see "Deviations from the plain user config").

## Run

```bash
node downstream/react-router/run.ts --install              # first time: clone + filtered frozen install, smoke
node downstream/react-router/run.ts --preset all
node downstream/react-router/run.ts --files packages/react-router/__tests__/dom/data-browser-router-test.tsx --modes ctrl-dom-full --grep submitter
node downstream/track.ts --suites react-router             # compare with downstream/baseline.json
pnpm vitest run --config downstream/vitest.config.ts react-router   # repros
```

Flags:

- `--preset smoke|all` (from `manifest.json`) or `--files a,b` (paths relative to the checkout).
- `--modes jsdom,ctrl-dom,ctrl-dom-full` (default: all three).
- `--workers N`: the same `--maxWorkers` for every mode so timings stay comparable.
- `--rounds N`: modes interleaved per round; wall and peak RSS are medians, counts come from the last round, and tests that change status between rounds are listed.
- `--latest`: upstream's `main` instead of the pinned commit.
- `--install`: install upstream's dependencies (below).
- `--checkout PATH`: default `checkout/`.
- `--shims react,dom,user-event,jest-dom`: ctrl-dom-full with a subset, as `testEnvironment` plus the preset's mapper entries for those packages only.
- `--grep PATTERN`: Jest `--testNamePattern`.
- `--no-build`: install what `release/` already holds instead of running `pnpm build`.
- `--no-report`: skip the Markdown report in `results/`.

## How it works

- `manifest.json` pins the commit and lists 3 files excluded in every mode (they import the package's build output; see TRIAGE.md). `checkout/` (gitignored) is a shallow detached clone. The runner refuses to run when upstream's tracked files are modified.
- `--install`: upstream's exact `packageManager` pnpm via `npx`, `--frozen-lockfile --ignore-scripts`, filtered to the root (Jest, Babel) and `{./packages/react-router}...`.
- When a ctrl-dom mode runs, `../release.ts` runs `pnpm build` and installs `release/ctrl-dom` and `release/dom-jest-environment` into `checkout/node_modules`, linked to the React and React DOM that `packages/react-router` resolves and to the checkout's own Jest packages. Jest resolves both from the tested package like any dependency and loads the environment natively: it is under `node_modules`, so upstream's babel transform skips it, as it skips every installed bundle. There are no warm-up rounds.
- Per mode, `packages/react-router/.ctrl-dom-harness/<mode>.config.mjs` (inside the package, so the probe resolves React and Testing Library from its `node_modules` and `@ctrl/*` from the installed copy; removed afterwards) imports upstream's ESM `jest.config.js` and overrides only `reporters`, `cacheDirectory`, `testPathIgnorePatterns` (the exclusions) and, in the ctrl-dom modes, what a user would change: upstream's `testEnvironment` becomes `testEnvironment: "@ctrl/dom-jest-environment"` (ctrl-dom) or `preset: "@ctrl/dom"` (ctrl-dom-full; upstream's own `testEnvironment` would override the preset's). In ctrl-dom-full the `@testing-library/jest-dom` setup file becomes `@ctrl/dom/jest-dom`, because Jest resolves setup files without `moduleNameMapper`. React Router's `@jest-environment node` files (server runtime, SSR) load that setup file too; without the environment the published bridges load `@ctrl/dom` themselves.
- The generated config throws if upstream changes its `testEnvironment`, adds a custom resolver, or (ctrl-dom-full) stops setting up `@testing-library/jest-dom`.
- Jest runs as upstream's `pnpm test` does (`--experimental-vm-modules`) on this process's Node, with `TZ=UTC`. On macOS it runs under `/usr/bin/time -l` for peak RSS.
- `json-reporter.cjs` writes the `jest --json` shape without `failureDetails`, because Jest's own `--json --outputFile` crashes on circular DOM nodes in thrown values.
- Output: raw Jest JSON, logs and probe receipts in `output/<mode>/`; the Markdown report in `results/<date>-<preset>.md`. Both are gitignored.

## Deviations from the plain user config

- **`resolver: resolver.cjs`, both ctrl-dom modes (instrumentation).** It records modules that resolve into this repository outside the checkout and, in ctrl-dom-full, stock Testing Library (see Guards). It changes no resolution.

## Guards

`probe.cjs` runs first in every test file (records in `output/<mode>/environments.jsonl`). In DOM files: jsdom mode is jsdom; in the ctrl-dom modes `@ctrl/dom` resolves to the installed copy, the environment (loaded by Node, outside the test registry) imported that same copy, and there is one @ctrl/dom per worker; ctrl-dom-full resolves every substituted `@testing-library/*` to the installed package; one React (`renderHook(() => useState())`). In `@jest-environment node` files it only checks that no DOM is installed.

`resolver.cjs` (ctrl-dom modes) appends to `output/<mode>/resolutions.jsonl` every module Jest resolves into this repository outside the checkout (our sources, `packages/*/dist` or `release/` instead of the installed copy) and, in ctrl-dom-full, every stock `@testing-library/{react,dom,user-event,jest-dom}` module (with `--shims`, only the substituted packages count).

The run fails on a missing report, probe errors, more than one React path, a workspace load, a substituted stock Testing Library module, a test-count mismatch with jsdom, or a failing jsdom baseline.
