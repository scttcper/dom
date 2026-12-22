# @ctrl/dom-jest-environment

Jest environment for [@ctrl/dom](https://www.npmjs.com/package/@ctrl/dom), replacing
`jest-environment-jsdom`.

```sh
pnpm add -D @ctrl/dom @ctrl/dom-jest-environment
```

Full stack (DOM + `@testing-library/*` mapped to `@ctrl/dom`):

```js
// jest.config.js
module.exports = {
  preset: "@ctrl/dom",
  setupFilesAfterEnv: ["@ctrl/dom/jest-dom"], // instead of "@testing-library/jest-dom"
};
```

DOM only (with stock Testing Library):

```js
module.exports = { testEnvironment: "@ctrl/dom-jest-environment" };
```

Opt in per file with `/** @jest-environment @ctrl/dom-jest-environment */`. Requires Jest 30+ and
Node 26+. Imports of `@ctrl/dom` and its subpaths inside tests share the environment's DOM
instance.

Options (`testEnvironmentOptions`), virtual-clock time skipping (`timeSkip`), and DOM differences
from jsdom are documented in the [@ctrl/dom README](https://www.npmjs.com/package/@ctrl/dom).

## Differences from jest-environment-jsdom

See [deviations.md](https://github.com/scttcper/dom/blob/main/docs/deviations.md) for the full list.

- `testEnvironmentOptions` accepts `createWindow` options (`url`, `width`, `platform`, etc.),
  `timeSkip` (default `true`; disable with `false` or `CTRL_DOM_TIME_SKIP=0`), and `nodeFetch: true`
  to keep Node's `fetch`/`Request`/`Response` (omitted by default to match `jest-environment-jsdom`).
  `compat` defaults to `"jsdom-26"` (matches `jest-environment-jsdom` 30, no `PointerEvent` or
  `matchMedia`); `"jsdom"` matches the latest jsdom and `"modern"` enables `ResizeObserver` and
  `inert`.
- `environment.dom` provides a minimal stand-in for jsdom's `JSDOM` (`window` and
  `reconfigure({ url })`).
- Pending timers are cleared at teardown, matching jsdom's `window.close()`.
- The test global is a plain (non-contextified) vm global (same as jsdom 30), and Node globals
  (`TextEncoder`, `structuredClone`, streams) are installed lazily like
  `jest-environment-node`, except `setImmediate`, `clearImmediate` and `MessageChannel`, which
  `jest-environment-jsdom` does not have either. `testEnvironmentOptions.globalsCleanup` is not implemented (jsdom's
  environment ignores it too).

## License

MIT. Third-party notices are in `NOTICE`.
