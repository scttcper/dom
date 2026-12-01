# React Router downstream triage

Suite: the Jest project of `packages/react-router` at the commit pinned in `manifest.json`, `--preset all`, 3 files excluded in every mode (see below). Jest 30 in native ESM mode (`--experimental-vm-modules`, babel-jest), jest-environment-jsdom 30 (jsdom 26), React 19, stock `@testing-library/react` / `user-event` / `jest-dom`. Current numbers: [README.md](README.md) (from `downstream/baseline.json`).

## Open

| # | tests | modes | cause | owner | status |
| --: | --: | --- | --- | --- | --- |
| 1 | 4 | both | `AbortSignal` is Node's: deep equality of a `Request` sees its abort listeners | dom-core (host delegates) | deviation |
| 2 | 1 | ctrl-dom-full, intermittent | `defer` "freezes the UI for aborted deferreds" waits on a real 50 ms `setTimeout` | upstream timing | flaky |

### 1. Host `AbortSignal` in deep equality (deviation): 4 tests

- Tests: `__tests__/router/router-test.ts` › "a router › data loading (new) › sends proper arguments to loaders"; `__tests__/router/fetchers-test.ts` › "fetchers › fetcher states › loader fetch", "loader submission fetch", "fetcher removal › uses current page matches and URL when reloading routes after submissions".
- Symptom: `expect(loaderSpy).toHaveBeenCalledWith({ request: new Request(...), … })` fails on the Request's signal: received `Symbol(kEvents): Map { "abort" => … }`, expected `undefined`.
- Cause: upstream's setup installs undici's `Request`, which gives each Request its own `new AbortController()` from the test realm's global, and the router adds `abort` listeners to `request.signal`. jsdom's controller keeps its state behind a non-enumerable impl symbol, so Jest's equality sees no own properties on either side. @ctrl/dom exposes Node's `AbortController`/`AbortSignal` (docs/deviations.md, "Window": they stay Node's so they work with Node APIs), which keep listeners in own enumerable symbol properties, so the listener lists are compared.
- Same family as react-hook-form's host `File` (its TRIAGE.md): host classes carry own symbol-keyed state that `toEqual` / `toHaveBeenCalledWith` compare.

### 2. Real-timer race (flaky): 1 test

`__tests__/data-memory-router-test.tsx` › "createMemoryRouter › defer › freezes the UI for aborted deferreds" waits on `await new Promise((r) => setTimeout(r, 50))` between steps, so it depends on scheduling under load. It passes in isolated runs. Listed as `flaky` for ctrl-dom-full in `downstream/baseline.json`.

## Fixed

| what | where fixed | repro |
| --- | --- | --- |
| Image button submitted `name.x=0&name.y=0` instead of the click's coordinate (2 tests) | `packages/dom/src/html/forms/` (HTMLInputElement activation behavior, form-submission.ts) | `repros/image-button-selected-coordinate.test.ts` |
| `@jest-environment node` files failed to load the jest-dom setup file without a DOM | published `@ctrl/dom` bridges load the DOM themselves when no environment installed one | none |
| ESM `import user from "@testing-library/user-event"` got the `.cjs` bundle's whole `module.exports` (`user.click is not a function`) | build: the bundle's `module.exports` is the API object | `tests/pack` |

## Excluded files (every mode)

`__tests__/rsc/server-test.ts`, `__tests__/rsc/server-function-redirect-test.ts`, `__tests__/dom/dom-export-test.tsx`: they import the package's own build output (`react-router/dom`, `react-router/internal/react-server-client` resolve to `dist/`), which the runner does not build. They fail to load on jsdom too.
