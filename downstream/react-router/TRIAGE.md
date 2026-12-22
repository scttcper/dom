# React Router triage

What still differs from jsdom at the pinned commit (`manifest.json`), and why. Current counts are in
[README.md](README.md).

## Host `AbortSignal` in deep equality

4 tests, both modes:

- `router/router-test.ts`: "sends proper arguments to loaders"
- `router/fetchers-test.ts`: "loader fetch", "loader submission fetch", "uses current page matches and URL
  when reloading routes after submissions"

They compare a `Request` with `toHaveBeenCalledWith`. Upstream's setup installs undici's `Request`, whose
signal comes from the test realm's `AbortController`, and the router adds `abort` listeners to it. jsdom
keeps listeners behind a non-enumerable symbol, so Jest sees nothing to compare. @ctrl/dom exposes Node's
`AbortController`, which keeps them in enumerable symbol properties, so the listener lists differ.

We keep Node's classes because they work with Node APIs. React Hook Form's `File` failure has the same cause.

## Real-timer race

`data-memory-router-test.tsx` "freezes the UI for aborted deferreds" waits on a real 50 ms `setTimeout`
between steps, so it can fail under load. Intermittent on ctrl-dom-full and listed as `flaky` in
`downstream/baseline.json`.

## Excluded files

`rsc/server-test.ts`, `rsc/server-function-redirect-test.ts` and `dom/dom-export-test.tsx` import the
package's own build output, which the runner does not build. They fail to load on jsdom too.
