# Comparison

Compare **jsdom**, **happy-dom** and **ctrl-dom** under Vitest with the same React tests.
`ctrl-dom` runs with stock Testing Library and its own stack. This harness generates the
repository README table and [RESULTS.md](RESULTS.md). Use `bench/` (`pnpm bench`) for per-package
allocation, GC per iteration, source vs bundle and the CI regression check.

```sh
pnpm build                    # ctrl-dom is measured from its bundles, as installed
pnpm compare                  # everything (~8 min), then RESULTS.md
pnpm compare --readme         # … and the README table
pnpm compare --only bench --contenders jsdom,ctrl-dom --time 500
pnpm compare:report           # rewrite RESULTS.md from the last results
```

Reports use each results file's run date, machine and contender versions. Regenerating a
report, even after a partial run, keeps old numbers tied to their original date and commit.

## What is measured

- **`vitest run`** (`suite.ts`): the wall time users feel across 100 React files generated
  by `lib/suite-files.ts` (render + role queries, stateful click, form typing with user-event).
  Vitest defaults to the forks pool with a fresh worker per file. Run 3 interleaved samples per
  contender, 4 workers per fresh `vitest` process. Every run must pass. Report wall time,
  per-file setup (`TestModule.diagnostic()`) and end-of-file worker RSS. `ctrl-dom-stack` uses
  `ctrlDom()` worker flags unless `COMPARE_WORKER_FLAGS=0`. `COMPARE_EXEC_ARGV` adds Node flags to
  all workers (bench/README.md, "Worker startup" for profiling and experiments).
- **`--pool vmForks`** (`suite.ts --pool vmForks`): same files, reused workers, fresh vm context
  and environment per file, where setup cost shows most. The report uses vmForks.
  `node comparison/suite.ts --pool vmThreads` (or `threads`) summarizes the other pools.
- **`jest`** (`jest-suite.ts`): same tests in CommonJS with `React.createElement`
  (`lib/jest-files.ts`) and `transform: {}` to skip transforms. Environments:
  jest-environment-jsdom (bundled jsdom 26), `@happy-dom/jest-environment` and
  @ctrl/dom-jest-environment (stock Testing Library or mapped to @ctrl/dom's). Run once per
  contender untimed for Jest's haste map, then 3 interleaved runs with 4 workers and a fresh Jest
  process each. Report wall time, per-file environment load (`perfStats`) and worker RSS.
- **Cold start** (`startup.ts`): 10 interleaved fresh Node processes per contender. Time its real
  Vitest environment `setup()`, including DOM import, then import React and Testing Library,
  render and call `getByRole`. Record heap after two forced GCs and RSS at the end.
- **`vitest bench`** (`benches/*.bench.ts`): same files on each contender's global `document`,
  one project per contender. Warm up, then run each benchmark for 1 s (`COMPARE_TIME`). Use
  `process.hrtime` because ctrl-dom virtualizes `performance.now()`. Vitest prints cross-project
  tables per benchmark. The report uses median iteration time and margin of error.

  - `dom.bench.ts` runs happy-dom's README comparison warm instead of one cold call, on a
    generated 220 KB app page (`fixtures/page.ts`): parse, serialize, `querySelectorAll` by tag,
    class, attribute and `:nth-child`, and custom elements with shadow roots. It also builds a
    form, dispatches through deep trees, reads `getComputedStyle` (plain and under a 1,200-rule
    CSS-in-JS sheet with a class change between reads), and mutates then queries.
  - `react.bench.tsx` uses `@testing-library/react` and user-event to render and query by role,
    type, click, rerender a keyed list, query text, call `findByRole` after a timer, and render
    and query by role under ≈1,200 Emotion/MUI-shaped CSS-in-JS rules (`fixtures/css-in-js.ts`),
    where ByRole visibility checks spend their time resolving styles.

- Query rows consume results with `Array.from`, as Testing Library and app code do. A bare
  `.length` would measure happy-dom's cached `querySelectorAll` NodeList. "Mutate, then query"
  measures after a document change, when that cache expires.
- ctrl-dom's virtual clock skips real waits for timer-driven `findByRole` and user-event delays.
  Read these timings as DOM work plus the effect of skipping idle time.
- `sameDomAs` contenders run DOM benchmarks once per shared DOM. All contenders run in Node.

## Adding a contender

Export a `Contender` (`contenders/types.ts`) from a file in `contenders/` and list it in
`contenders/index.ts`. Every runner and the report pick it up. Add its package as a dependency.

```ts
// contenders/linkedom.ts
import { createRequire } from "node:module";
import type { Contender } from "./types.ts";

const require = createRequire(import.meta.url);
const environment = new URL("../lib/linkedom-environment.ts", import.meta.url).pathname;

export const linkedom: Contender = {
  id: "linkedom",
  label: "linkedom",
  version: () => require("linkedom/package.json").version,
  // A built-in Vitest environment name, or a path to a module exporting an Environment.
  environment,
  loadEnvironment: async () => (await import(environment)).default,
  imports: { react: "@testing-library/react", userEvent: "@testing-library/user-event" },
};
```

Optional fields:

- `environmentOptions`
- `preload` and `external` (module loading in Vitest workers)
- `alias` (redirect stock `@testing-library/*` imports, as in `ctrl-dom-stack`)
- `sameDomAs` (reuse another contender's DOM with a different Testing Library stack)
- `check` (fail early with instructions, e.g. "run `pnpm build`"), `env` (worker variables)
- `jest` (environment, `moduleNameMapper` entries and column label, required for a Jest row)

## Adding a benchmark

In `benches/`, call `measure(context, "Label", fn)` in a test. It runs for every contender and
the label names its report row. Add the label to `README_ROWS` in `report.ts` for the README table.
