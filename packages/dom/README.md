# @ctrl/dom

A fast DOM implementation for testing React components, replacing jsdom or happy-dom. Includes
built-in `@testing-library/react`, `/dom`, `/user-event`, and `/jest-dom` implementations built on
the same DOM—swap only the DOM, or replace the whole stack without changing tests.

Requires **Node 26+**, **React 19**, and **Vitest 5+**, **Jest 30+**, `node:test`, or **Bun**.
Benchmarks and compatibility details are on [GitHub](https://github.com/scttcper/dom#readme).

## Vitest

```sh
pnpm add -D @ctrl/dom
```

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { ctrlDom } from "@ctrl/dom/vitest";

export default defineConfig({ plugins: [ctrlDom()] });
```

`ctrlDom()` sets the test environment and aliases `@testing-library/*` to `@ctrl/dom`. Pass
`ctrlDom({ testingLibrary: false })` to swap only the DOM and keep stock Testing Library packages.

Options go directly to `ctrlDom({ url: "http://localhost:3000/", width: 1280 })`, and individual
files can opt in with `// @vitest-environment ctrl-dom`.

## Jest

```sh
pnpm add -D @ctrl/dom @ctrl/dom-jest-environment
```

```js
// jest.config.js
module.exports = {
  preset: "@ctrl/dom",
  setupFilesAfterEnv: ["@ctrl/dom/jest-dom"], // instead of "@testing-library/jest-dom"
};
```

For DOM only (with stock Testing Library), set `testEnvironment: "@ctrl/dom-jest-environment"`
instead of the preset. Pass options via `testEnvironmentOptions`, or opt in per file with
`/** @jest-environment @ctrl/dom-jest-environment */`.

## Other test runners

`@ctrl/dom/register` installs a window on `globalThis` with Testing Library auto-cleanup:

- **`node:test`:** `node --import @ctrl/dom/register --test` (add `--import tsx` for `.tsx` files).
- **Bun:** add `preload = ["@ctrl/dom/register"]` under `[test]` in `bunfig.toml` (pass `--isolate`
  for a fresh window per file).
- **Programmatic:**

```ts
import { register, unregister } from "@ctrl/dom/register/pure";

const { window } = register({ url: "http://localhost:5173/", compat: "modern", width: 1280 });
unregister();
```

## Direct imports

| Instead of | Import |
| --- | --- |
| `@testing-library/react` | `@ctrl/dom/react` |
| `@testing-library/dom` | `@ctrl/dom/testing-library` |
| `@testing-library/user-event` | `@ctrl/dom/user-event` |
| `@testing-library/jest-dom` | `@ctrl/dom/jest-dom` (`/vitest`, `/matchers`, `/jest-globals`) |
| `aria-query` + `dom-accessibility-api` | `@ctrl/dom/aria` |
| `jsdom` / `happy-dom` | `@ctrl/dom` (`createWindow()`, `installGlobals(window)`) |
| `@happy-dom/global-registrator` | `@ctrl/dom/register` |

All subpaths share the active environment's DOM instance across Jest, Vitest, and
`@ctrl/dom/register`, so `instanceof` checks hold.

## Options

Pass to `ctrlDom({ ... })` in Vitest, `testEnvironmentOptions` in Jest, or `register({ ... })`:

| Option | Default | Description |
| --- | --- | --- |
| `url` | `http://localhost:3000/` (Vitest), `http://localhost/` (Jest) | Document URL |
| `width`, `height` | `1024` × `768` | Viewport size (`innerWidth`/`innerHeight`, `matchMedia`) |
| `timeSkip` | `true` | Skip idle timer waits on a virtual clock (`false` for real time) |
| `compat` | `"jsdom"` (Vitest), `"jsdom-26"` (Jest) | Global API surface (`"jsdom-26"`, `"jsdom"` for the latest jsdom, or `"modern"`) |
| `layout` | off | `"lite"` enables an approximate box model ([docs/layout.md](https://github.com/scttcper/dom/blob/main/docs/layout.md)) |
| `testingLibrary` (Vitest) | `true` | Alias `@testing-library/*` to `@ctrl/dom` |
| `jsxRuntime` (Vitest) | `true` | Bypass Vitest's CommonJS proxy for React, its JSX runtimes, `react-dom`, and `react-dom/client` |
| `sharedWorkers` (Vitest) | `false` | Reuse workers across files with window/module resets |
| `debug` (Vitest) | off | `"aria"` or `"compact"` ([docs/agent-debugging.md](https://github.com/scttcper/dom/blob/main/docs/agent-debugging.md)) |

To spy on the `createRoot` call made by `render()`, use `import ReactDOMClient from "react-dom/client"`
and `vi.spyOn(ReactDOMClient, "createRoot")`. The default import is the same object that `render()`
gets from `require("react-dom/client")`. With `jsxRuntime` enabled, a namespace import
(`import * as ReactDOMClient`) holds its own copy of `createRoot`.

### Shared workers

`ctrlDom({ sharedWorkers: true })` sets Vitest's `isolate: false` and resets first-party modules,
the window, and Testing Library cleanup between files (requires `testingLibrary: true`). Opt-in
because `node_modules` caches, `<head>`, global listeners, and worker heap persist across files.
Ignored under VM pools (`vmThreads`/`vmForks`).

## Time skipping

Timers run on a virtual clock that skips idle waits when no microtasks, immediates, or real I/O are
pending, advancing `Date`, `performance.now()`, and event timestamps with it. Fake timers
(`vi.useFakeTimers()`, `jest.useFakeTimers()`) override it as usual. Pass `timeSkip: false` in
config or per-file environment options to use real-time timers.

## Agent debugging

Set `ctrlDom({ debug: "aria" })` to replace HTML dumps in test failures with compact
Playwright-style accessibility snapshots and closest-match hints. `@ctrl/dom/jest-dom` also includes
`expect(el).toMatchAriaSnapshot(template)`. See
[docs/agent-debugging.md](https://github.com/scttcper/dom/blob/main/docs/agent-debugging.md).

## Differences from jsdom

Unlike jsdom and happy-dom, `@ctrl/dom` does not execute `<script>` tags, navigate pages, or load
resources via window `fetch`. Like jsdom, geometry returns zeros unless `layout: "lite"` is enabled.
Full list: [docs/deviations.md](https://github.com/scttcper/dom/blob/main/docs/deviations.md).

## License

MIT. Includes code ported from Testing Library, dom-accessibility-api, aria-query, Playwright,
jsdom, and others; copyright notices and licenses are in `NOTICE`.
