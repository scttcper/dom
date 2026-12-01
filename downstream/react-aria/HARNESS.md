# React Aria downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs the **unmodified** upstream [`adobe/react-spectrum`](https://github.com/adobe/react-spectrum)
Jest suite for `react-aria` (hooks; the former `@react-aria/*` packages' tests now live in
`packages/react-aria/test`) and `react-aria-components` on our stack and compares it with
upstream's jsdom baseline.

## Run

```sh
pnpm downstream:react-aria --install                # first time: clone + focused yarn install, then smoke
pnpm downstream:react-aria --preset interactions    # react-aria/test/{interactions,focus,selection}
pnpm downstream:react-aria --preset all             # react-aria/test + react-aria-components/test
node downstream/react-aria/run.ts --files packages/react-aria-components/test/Menu.test.tsx --modes ctrl-dom-full --grep "click outside"
pnpm vitest run --config downstream/vitest.config.ts react-aria   # standalone repros (TRIAGE.md)
```

| option | purpose |
| --- | --- |
| `--preset smoke\|interactions\|all`, `--files a,b` | what to run (smoke: RAC Button, Checkbox, TextField, Select, ComboBox, Menu, Dialog, Tabs); entries are Jest path patterns |
| `--modes jsdom,ctrl-dom,ctrl-dom-full` | modes, run sequentially in the given order |
| `--workers N` | Jest `--maxWorkers`, identical for every mode (default `min(4, max(2, cores/2))`) |
| `--checkout PATH` | upstream checkout directory (default `checkout/`) |
| `--install` | `yarn workspaces focus` with upstream's exact Yarn (`.yarn/releases`), immutable lockfile, lifecycle scripts off, then upstream's root `postinstall` (patch-package + generated icons) |
| `--latest` | move the checkout to upstream `main` (detached; refuses tracked local changes); the report flags it |
| `--shims react,dom,user-event,jest-dom` | ctrl-dom-full: substitute only some packages (bisect a failure to one of ours): `testEnvironment` plus the preset's `moduleNameMapper` entries for those packages instead of the whole preset |
| `--triage all\|fake-raf,no-pointer-event,isolate` | diagnostic shims for the ctrl-dom modes (below); the report is named `<date>-<preset>-triage.md` and labelled as not a compatibility result |
| `--no-build` | ctrl-dom modes: install what `release/` already holds instead of running `pnpm build` first |
| `--grep PATTERN` | Jest `--testNamePattern` |
| `--no-report` | skip the `results/<date>-<preset>.md` report |

### Triage shims

`fake-raf` and `no-pointer-event` live in `jest-environment.mjs`, a subclass of the installed
`@ctrl/dom-jest-environment` that becomes the `testEnvironment` when either is set. `isolate` is
runner-level.

- `fake-raf`: rebuilds the environment's `ModernFakeTimers` after the window exists, so
  `jest.useFakeTimers()` fakes `requestAnimationFrame`.
- `no-pointer-event`: deletes the global `PointerEvent`, to count failures that come from the
  suite assuming jsdom 26.
- `isolate`: `workerIdleMemoryLimit: 1`, so Jest recycles the worker after every test file and no
  file can see state another file left on shared interface prototypes.

## What it does

1. **Mirror**: `checkout/` (gitignored) is a shallow, detached clone of `manifest.json`'s pinned
   commit. The runner refuses to run when upstream tracked files are modified.
2. **Install**: the focused workspace list in `manifest.json` (RAC, react-aria, react-stately,
   `@react-stately/flags`, the Spectrum Provider some tests render, both test-utils, icon
   workspaces). Upstream's `.nvmrc` pins Node 24; every command is spawned with the runner's own
   `process.execPath` (Node 26, required by @ctrl/dom-jest-environment), jsdom baseline included.
3. **Install the release** (ctrl-dom modes; `../release.ts`): `pnpm build` (skipped with
   `--no-build`), then copies of `release/ctrl-dom` and `release/dom-jest-environment` in the
   checkout's `node_modules`, as a package manager installs them. Their dependencies are linked to
   the checkout's own copies: React from the tested packages (Yarn hoists it to the root), Jest's
   packages from the checkout's Jest. Nothing loads from this workspace's `packages/`.
4. **Wrap, don't edit**: per mode it writes `checkout/.ctrl-dom-harness/<mode>.config.cjs`
   (untracked, removed after the run), which `require`s upstream's `jest.config.js` and overrides
   only:
   - `projects` dropped (it would reload upstream's jsdom config); `reporters` set to default plus
     `json-reporter.cjs`, a cycle-safe replacement for `--json --outputFile`; per-mode
     `cacheDirectory`;
   - ctrl-dom: `testEnvironment: '@ctrl/dom-jest-environment'` instead of upstream's `'jsdom'`;
   - ctrl-dom-full: `preset: '@ctrl/dom'` (the installed `jest-preset.cjs`: the environment plus
     `@testing-library/{react,dom,user-event,jest-dom}` and their subpaths mapped to the package's
     `.cjs` bundles), with upstream's `testEnvironment` removed so it does not override the
     preset's. The bundles live in `node_modules`, which upstream's `transformIgnorePatterns`
     exclude, so Jest loads them as published, without SWC;
   - both ctrl-dom modes, forced by upstream: `moduleNameMapper` entries for `@ctrl/dom` and its
     subpaths, generated from the installed package's `exports` (`require` targets). Upstream's
     resolver (`lib/jestResolver.js`) deletes `exports` from every package but React Aria's,
     Spectrum's and Stately's, so Jest would otherwise resolve `@ctrl/dom` to its ES module `main`
     and find none of the subpaths the bundles `require`. A user with upstream's resolver needs
     the same entries;
   - `--triage` with an environment shim: `testEnvironment` set to `jest-environment.mjs`, copied
     into the harness directory so it resolves the installed environment. It is a `.mjs` file
     because Jest loads a testEnvironment through the project's `transform`, and upstream's SWC
     transform would compile a `.js` one to CommonJS;
   - `setupFilesAfterEnv: [probe.cjs, ...upstream]`. Upstream's `testEnvironmentOptions`,
     `resolver` and `transform` are kept.
5. **Guards** (`probe.cjs`, first in every test file; records in `output/<mode>/environments.jsonl`):
   jsdom mode runs jsdom; ctrl-dom modes run under @ctrl/dom-jest-environment on **the installed
   release** with **one @ctrl/dom per worker** (`require('@ctrl/dom') === env instance`,
   `.Node === globalThis.Node`, `document instanceof Document`); ctrl-dom-full resolves every
   `--shims` `@testing-library/*` to the installed package and the rest to stock (ctrl-dom: all
   stock); **one React**: `renderHook(() => React.useState())` through
   `@testing-library/react/pure` with the React the tests import (a second copy fails with
   "Invalid hook call"). After each file's tests it records every module the file's Jest registry
   and its worker loaded (`output/<mode>/loads.jsonl`): **nothing may load from this repository
   outside the checkout** (any mode), and ctrl-dom-full with every shim may load **no stock
   Testing Library entry point**. Deeper stock files are allowed: a third-party add-on such as
   shadow-dom-testing-library reaches into `@testing-library/dom/dist/role-helpers` whatever the
   mapping says. A failed probe or guard fails the run's exit code.
6. **Run** `node jest.js --config <wrapper> --ci --maxWorkers N <patterns>` under
   `/usr/bin/time -l` (macOS) with upstream's `yarn test` env (`STRICT_MODE=1 VIRT_ON=1`).
   Inherited `CI_NODE_TOTAL`/`CI_NODE_INDEX` are cleared so sharding never shrinks the selection.
7. **Report**: `output/<mode>/` is deleted first; it gets `report.json`, `jest.log`,
   `summary.json` (with the installed paths and the build it came from) and the probe records.
   `results/<date>-<preset>.md` (gitignored): per-mode counts, wall, peak RSS (max RSS of Jest and
   the workers it reaps), tests passing on jsdom but failing here, missing tests, failures by
   component and by error signature. The exit code is non-zero when a report or probe receipt is
   missing, a probe or module-load guard failed, the jsdom baseline fails, or the discovered test
   set differs from jsdom.

## Modes

| mode | DOM environment | Testing Library packages |
| --- | --- | --- |
| `jsdom` | upstream's config unchanged: `jest-environment-jsdom` 30.4.1, jsdom 26.1.0 | stock from yarn.lock: RTL 16.3.2, DTL 10.4.1, user-event 14.6.5 (upstream-patched), jest-dom 6.9.1 |
| `ctrl-dom` | `testEnvironment: '@ctrl/dom-jest-environment'` (installed release) | stock, as above |
| `ctrl-dom-full` | `preset: '@ctrl/dom'` (installed release) | ours: the preset maps them to the installed `@ctrl/dom`'s `.cjs` bundles |

## Caveats

- Upstream's suite targets jsdom 26, which lacks `PointerEvent`, `DragEvent`/`DataTransfer` and
  `CSS`. React Aria feature-detects these, so exposing them changes code paths. The environment's
  default `compat` profile (`jsdom-26`) leaves `PointerEvent` out for that reason.
- Upstream patches user-event (`.yarn/patches`: dispatch `new Event('change')` in
  `prepareDocument`, follow focus into iframes in `getActiveElement`); ctrl-dom-full replaces the
  patched package with ours.
- The ctrl-dom modes measure the published build, not the working tree: `pnpm build` runs first
  and `--no-build` installs whatever `release/` holds. The installed copy cannot change while the
  suite runs, so rebuilds by other agents mid-run do not affect it.
- Startup cost is what users pay: the environment and @ctrl/dom load as built ES modules (Node's
  `require(esm)`, once per worker), the Testing Library bundles as CommonJS through Jest's
  registry. Nothing is type-stripped or SWC-compiled on our side.
- Wall times are diagnostics on a shared machine, all modes with the same worker count, not
  benchmarks.
