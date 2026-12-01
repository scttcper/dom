# React Hook Form downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs the **unmodified** upstream [`react-hook-form/react-hook-form`](https://github.com/react-hook-form/react-hook-form)
Jest `Web` project (132 files, 1,965 tests: `register`, `Controller`/`useController`,
`useFieldArray`, `useWatch`, `useFormState`, `handleSubmit`, validation, resolvers) on three
stacks and compares each against the jsdom baseline. The ctrl-dom modes use the published
`@ctrl/dom` and `@ctrl/dom-jest-environment`, built by `pnpm build` and installed into the
checkout, configured as their README tells Jest users to: never our TypeScript sources or
per-package dist files.

| mode | DOM | Testing Library |
| --- | --- | --- |
| `jsdom` | `jest-fixed-jsdom` (jest-environment-jsdom 30 / jsdom 26 plus Node's fetch globals), upstream config unchanged | stock, from upstream's lockfile |
| `ctrl-dom` | `testEnvironment: "@ctrl/dom-jest-environment"` with `nodeFetch: true` (its jest-fixed-jsdom equivalent) | stock, from upstream's lockfile |
| `ctrl-dom-full` | `preset: "@ctrl/dom"` (the same environment) with `nodeFetch: true` | ours: the preset maps `@testing-library/{react,dom,user-event,jest-dom}` (+ subpaths) to `@ctrl/dom`'s CommonJS bundles |

## Why React Hook Form

The component-library suites (Base UI, Radix, React Aria) drive widgets through pointer and
keyboard events. React Hook Form drives *native form controls* through refs: it reads
`checked`/`value`/`files`/`selectedOptions`/`attributes` straight off the DOM, registers
uncontrolled inputs, and validates on `input`/`blur`/`submit`. It is also one of the most
installed React libraries. Jest 30 + pnpm + no build step (tests import `src/`).

## Run

```bash
node downstream/react-hook-form/run.ts --install          # first time: clone pinned commit + frozen install, smoke preset
node downstream/react-hook-form/run.ts --preset all       # the whole Web project (what the baseline tracks)
node downstream/react-hook-form/run.ts --files src/__tests__/useForm/register.test.tsx --modes ctrl-dom --grep 'disabled'
pnpm vitest run --config downstream/vitest.config.ts react-hook-form   # standalone repros
```

Other flags: `--workers N` (Jest `--maxWorkers`, same for every mode), `--rounds N` (interleave the
modes N times; report median wall/RSS and list tests that change status between rounds),
`--latest` (upstream `master` instead of the pin), `--shims react,dom,user-event,jest-dom` (ctrl-dom-full
subset, for bisecting: `testEnvironment: "@ctrl/dom-jest-environment"` plus the installed preset's
`moduleNameMapper` entries for those packages only), `--checkout PATH` (upstream mirror location,
default `checkout/`), `--no-build` (install what `release/` already holds), `--no-report`.

## How it works

- `manifest.json` pins `170a9e75bd4deb44d4c90ba7e196628ba95148d1` (master, committed 2026-11-28).
  The runner mirrors it into gitignored `checkout/` (shallow fetch, detached) and refuses to run
  when tracked upstream files are modified.
- `--install` runs `pnpm@11.7.0` (upstream has no `packageManager` field; 11.7.0 is what its CI
  action installs) with `--frozen-lockfile --ignore-scripts`.
- When a ctrl-dom mode runs, it runs `pnpm build` (unless `--no-build`) and installs
  `release/ctrl-dom` and `release/dom-jest-environment` into `checkout/node_modules`
  (`../release.ts`: copies under `node_modules/.ctrl-dom`, with `node_modules/@ctrl/dom` and
  `node_modules/@ctrl/dom-jest-environment` linked to them). Their React, React DOM and Jest
  packages (`@jest/environment`, `jest-util`, ...) are links to upstream's own copies, so the
  bundles' `react` imports reach the tests' single React.
- Jest resolves `@ctrl/dom-jest-environment` and `preset: "@ctrl/dom"` (its `jest-preset.cjs`) from
  the checkout like any dependency. The environment and the bundles are plain `.js`/`.cjs` under
  `node_modules`, which upstream's SWC transform (`^.+\.tsx?$`) and `transformIgnorePatterns`
  leave alone; the environment loads the DOM once per worker, natively. In the test registry
  `@ctrl/dom` and `@ctrl/dom/internal` resolve to the package's bridges, which hand every importer
  the environment's DOM instance: no `moduleNameMapper` of ours is needed.
- Per mode it writes `checkout/.ctrl-dom-harness/<mode>.config.cjs` (removed afterwards), which
  `require`s upstream's `scripts/jest/jest.config.js`, picks the `Web` project (upstream's
  `TEST_ENV=web`; the `Server` project runs on `testEnvironment: node`) and overrides only: upstream's
  `testEnvironment` line, dropped in the ctrl-dom modes and replaced by `testEnvironment` (ctrl-dom)
  or `preset` (ctrl-dom-full); `testEnvironmentOptions`, upstream's (`customExportConditions`) plus
  `nodeFetch: true`, the one option a user moving off jest-fixed-jsdom adds; the probe in front of
  `setupFilesAfterEnv`; reporters (`json-reporter.cjs`, cycle-safe) and a per-mode cache directory.
  Upstream's `scripts/jest/setup.ts` imports `@testing-library/jest-dom`, which the preset maps.
- The probe and the reporter are copied into `.ctrl-dom-harness` too, so nothing Jest loads lives
  in this repository outside the checkout.
- Every mode runs on this process's Node (26), not the Node 22 upstream's CI uses.

## Guards (per test file; any failure makes the exit code 1)

`probe.cjs` runs first in every file and appends a receipt to `output/<mode>/environments.jsonl`:
jsdom mode runs jsdom; the ctrl-dom modes run under the **installed** @ctrl/dom-jest-environment
(its entry is in the worker's module cache), `@ctrl/dom` resolves to the installed package, and
there is **one @ctrl/dom per worker** (`require('@ctrl/dom') ===` the environment's instance);
ctrl-dom-full resolves every `@testing-library/*` named by `--shims` to the installed package's
bundles (stock otherwise); **one React** (`renderHook` through the Testing Library the tests import,
with the React they import). After the file's tests, the probe appends to
`output/<mode>/loads.jsonl` every module the file's registry and the worker loaded from **this
repository outside the checkout** (our sources, per-package dists), which must be none in every
mode, and in ctrl-dom-full every stock `@testing-library/{react,dom,user-event,jest-dom}` module,
which must be none with all four `--shims`. The run also fails when a mode reports more than one React
path, when the probe never ran, when the jsdom baseline fails, or when a mode discovers a different
set of tests than jsdom.

## Output

- `output/<mode>/` (gitignored): Jest JSON (`report.json`), `jest.log`, `summary.json`, probe records.
- `results/<date>-<preset>.md` (gitignored): per-mode counts, wall, peak RSS (`/usr/bin/time -l`), tests that pass
  on jsdom but fail on ctrl-dom, failures by test file and error signature.
- `TRIAGE.md`: what still differs and why; `repros/` (run via `downstream/vitest.config.ts`).
