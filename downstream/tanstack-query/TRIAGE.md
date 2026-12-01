# TanStack Query downstream triage

Suite: the Vitest projects of `packages/react-query`, `packages/react-query-persist-client` and
`packages/react-query-devtools` at the commit pinned in `manifest.json`, `--preset all`. Current
numbers are in [README.md](README.md) (from `downstream/baseline.json`).

## Open

None. Every test passes in all three modes.

What this suite covers that the component-library suites do not: query and mutation state
machines driven by `vi.useFakeTimers()` and `vi.advanceTimersByTimeAsync`, React Suspense and
transitions, error boundaries, `notifyManager` batching wrapped in `act`, hydration and SSR
helpers, persisters (async restore on fake timers), and the devtools panel mounting into a
`shadowDOMTarget`.

## Fixed

| what | where fixed |
| --- | --- |
| A second React through react-dom in `react-query-persist-client` and `react-query-devtools` (they depend on `react` only, so react-dom resolved to this workspace's copy). Harness bug, not @ctrl/dom. | run.ts: the installed release links react-dom to the copy `react-query` resolves; the guard fails the run on more than one react-dom copy or one outside the checkout |

## Notes

- Type tests (`*.test-d.tsx`) and CI coverage are off in every mode: tsc never touches the DOM.
- `@testing-library/react-render-stream` (used by `useInfiniteQuery.test.tsx` and imported by
  react-query's `test-setup.ts`) imports `@testing-library/react` and `dom` itself and its own
  jsdom for DOM snapshots. ctrl-dom-full inlines it so its Testing Library imports reach ours (the
  stock-import guard ignores the add-on itself).
