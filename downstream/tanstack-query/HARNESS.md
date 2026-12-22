# TanStack Query downstream harness

What the TanStack Query runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`TanStack/query`](https://github.com/TanStack/query)'s Vitest projects of the React
adapter packages (manifest.json `packages`: `react-query`, `react-query-persist-client`,
`react-query-devtools`). `react-query-next-experimental` has no tests.

```bash
node downstream/tanstack-query/run.ts --files packages/react-query/src/__tests__/useQuery.test.tsx --modes ctrl-dom-full --grep 'should retry'
```

## Why TanStack Query

The other downstream suites are component libraries (Radix, Base UI, React Aria), forms, a router
and an app (Sentry). TanStack Query is the most used React data-fetching library and its tests are
about asynchrony: fake timers (`vi.advanceTimersByTimeAsync`), Suspense, transitions, error
boundaries, `act`-wrapped notification batching, hydration and persisters.

## Setup

- `--install` filters to the root and `{./packages/<tested>}...` (no examples, integrations or
  other frameworks). Packages resolve each other's `src/` through an export condition, so no build
  is needed.
- The installed @ctrl/dom links to the React that `packages/react-query` resolves; the other two
  packages depend on `react` only and get the same React DOM.
- The wrapper config imports each package's own `vite.config.ts`, adds `resolve.dedupe` for React
  and Vitest, anchors `dir` and `setupFiles` to the package, and runs the three as one Vitest
  `projects` run. Filters are passed as absolute paths because each project matches them against
  its own `src/`.
- Run with `TZ=UTC` and `CI` unset (upstream's configs turn coverage on under CI).

### Differences from what a user would write

- `typecheck.enabled` and coverage are off in every mode (type tests never touch the DOM).
- `environment: 'ctrl-dom'` in the ctrl-dom modes: upstream names jsdom, and the plugin only
  replaces an unset environment (a user would delete the line).
- ctrl-dom-full inlines `@testing-library/react-render-stream`, so its own imports of
  `@testing-library/react|dom` go through the aliases instead of loading the stock packages next
  to ours.

## Caveats

- The tests themselves are fast, so per-file loading decides the wall time.
- Every mode loads jsdom: `@testing-library/react-render-stream`, which react-query's
  `test-setup.ts` imports in every file, imports its own jsdom statically.
- Two of the packages depend on `react` only, so the runner links their react-dom to the copy
  `react-query` resolves. A second copy would bring a second React.
