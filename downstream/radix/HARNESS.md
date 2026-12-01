# Radix Primitives downstream harness

How the runner works, every option and what it checks. How to run it and its latest results: [README.md](README.md).

Runs the unmodified upstream [`radix-ui/primitives`](https://github.com/radix-ui/primitives) Vitest
`unit` project (47 files, 1,143 tests: dialogs, menus, select, slider, toast, form, focus scope,
dismissable layer, `vitest-axe`/axe-core checks) on three stacks and compares each against the
jsdom baseline. The ctrl-dom modes use the published `@ctrl/dom`, built by `pnpm build` and
installed into the checkout, configured as its README tells users to. Never our TypeScript sources.

| mode | DOM | Testing Library |
| --- | --- | --- |
| `jsdom` | jsdom 29.1.1 (upstream config, unchanged) | stock, from upstream's lockfile |
| `ctrl-dom` | `@ctrl/dom` via `ctrlDom({ testingLibrary: false })` | stock, from upstream's lockfile |
| `ctrl-dom-full` | `@ctrl/dom` via `ctrlDom()` | ours: the plugin's aliases send `@testing-library/{react,dom,user-event,jest-dom}` (+ subpaths) to `@ctrl/dom/*` |

Radix qualifies because it uses Vitest with `environment: 'jsdom'` and stock Testing Library, its
tests are interaction-heavy, and its packages point `main` at `src/index.ts`, so tests need no build.

## Run

```bash
pnpm downstream:radix --install             # first time: clone pinned commit + frozen install
pnpm downstream:radix --preset smoke        # 6 packages (the default preset)
pnpm downstream:radix --preset interactions # 24 interaction-heavy packages
pnpm downstream:radix --preset all          # the whole unit project
pnpm downstream:radix --files packages/react/form/ --modes ctrl-dom --grep 'explicit wiring'
pnpm vitest run --config downstream/vitest.config.ts radix   # standalone repros
```

Other flags:

- `--modes jsdom,ctrl-dom,ctrl-dom-full`: which modes to run (default all three).
- `--workers N`: default 4 (or fewer cores) in every mode.
- `--rounds N`: interleave the modes N times; report median wall/RSS and list tests that change
  status between rounds.
- `--latest`: upstream `main` instead of the pin.
- `--checkout PATH`: use another upstream checkout (default `checkout/`).
- `--shims dom,react`: ctrl-dom-full with a subset of our Testing Library packages, for bisecting:
  `ctrlDom({ testingLibrary: false, compileCache: true })` plus aliases for those packages only.
- `--no-build`: install what `release/` already holds instead of running `pnpm build`.
- `--upstream-retry`: keep upstream's `retry: 1`.
- `--no-report`: skip writing `results/<date>-<preset>.md`.

## How it works

- `manifest.json` pins the upstream commit. The runner mirrors it into gitignored `checkout/`
  (shallow fetch, detached checkout) and refuses to run if tracked upstream files are modified.
- `--install` runs upstream's exact pnpm (`packageManager`) with
  `--frozen-lockfile --ignore-scripts`, filtered to the root, `packages/**` and `internal/**`
  (Storybook and the Next.js SSR app are not needed).
- When a ctrl-dom mode runs, the runner calls `pnpm build` and installs `release/ctrl-dom` into
  `checkout/node_modules` (`../release.ts`). It links to the checkout's own React, React DOM and
  Vitest: the workspace root's devDependencies, which every package under `packages/` resolves.
- A wrapper config is generated per mode in `checkout/.ctrl-dom-harness/` (deleted afterwards). It
  lives inside the checkout so Vitest's config loader resolves upstream's `vitest` and `vite` and
  the installed `@ctrl/dom`. It imports upstream's `vitest.config.mts`, picks the `unit` project
  and `mergeConfig`s in the `ctrlDom()` plugin from `@ctrl/dom/vitest`. `@ctrl/dom` loads from
  `node_modules` like any dependency, so the environment and the test realm share one instance.
- Differences from what a user would write: `environment: 'ctrl-dom'` in the ctrl-dom modes, since
  upstream names jsdom and the plugin only replaces an unset environment (a user would delete the
  line); the `vitest4(...)` adapter below; `retry: 0` and the probe setup file in every mode. A
  `--shims` subset also inlines the stock Testing Library packages left in place, so their imports
  of a substituted package go through the aliases.
- Vitest runs with this process's Node (26), not the checkout's `.nvmrc` (24).
- No warm-up rounds: every round is measured.

### Vitest 4

Upstream is on Vitest 4.1, below the plugin's `vitest >=5` peer range, and `ctrlDom()` does not
support Vitest 4. The generated config keeps a small `vitest4(...)` wrapper that passes Vitest 4's
`experimental_defineCacheKeyGenerator` to `configureVitest` under the Vitest 5 name
`defineCacheKeyGenerator` (a no-op on Vitest 5). Without it the run stops at startup
(`t is not a function`). Nothing else is adapted. ctrl-dom-full still enables the compile cache,
which Vitest 4 never writes because it SIGTERMs its forks before Node flushes it (bench/README.md
"Worker startup").

### Defaults and retry

- Radix never branches on `navigator.userAgent`, so the ctrl-dom modes keep `@ctrl/dom`'s default
  options (URL `http://localhost:3000/`, the same as Vitest's jsdom environment).
- Retry is forced to 0 in every mode. Upstream's `retry: 1` would hide intermittent failures on
  either engine; `--upstream-retry` restores it. The jsdom baseline passes with 0.

## Guards

Checked on every run and reported in the results header. Any failure makes the exit code 1.

- one `react` module id per mode (resolution records, `output/<mode>/resolutions.jsonl`);
- nothing resolves into this repository outside the checkout (only the installed copy of ours
  is loaded);
- a setup-file probe per worker (`output/<mode>/environments.jsonl`): jsdom mode runs jsdom; in
  the ctrl-dom modes `@ctrl/dom` resolves to the installed copy and
  `document instanceof Document && Node === dom.Node && window === globalThis` holds against the
  `@ctrl/dom` module the test realm imports (single instance);
- ctrl-dom-full: each aliased specifier is the same module as its `@ctrl/dom/*` target, and no
  import resolved into a stock `@testing-library/{react,dom,user-event,jest-dom}` package;
- discovered test counts equal jsdom's, and the jsdom baseline exits 0.

## Output

- `output/<mode>/` (gitignored): Vitest JSON report, log, `summary.json`, receipts.
- `results/<date>-<preset>.md` (gitignored): per-mode counts, wall, peak RSS (`/usr/bin/time -l`),
  tests that pass on jsdom but fail on ctrl-dom, failures by component and error signature.
- `TRIAGE.md`: open and fixed clusters with repros (`repros/`, run via `downstream/vitest.config.ts`).
