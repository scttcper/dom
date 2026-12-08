# @ctrl/dom/vitest-environment

Vitest environment that installs an `@ctrl/dom` window as test globals. Loaded via the `ctrlDom()`
plugin (Vitest cannot resolve scoped package names directly as environment names):

```ts
// vitest.config.ts
import { ctrlDom } from "@ctrl/dom/vitest";

export default defineConfig({
  plugins: [ctrlDom({ testingLibrary: false, url: "http://localhost:3000/" })],
});
```

With the plugin installed, individual files can opt in via `// @vitest-environment ctrl-dom`.
Requires `vitest` >= 5.

## Options

Pass options to `ctrlDom({ ... })` or `environmentOptions["ctrl-dom"]`:

- `createWindow` options (`url`, `width`, `height`, `userAgent`, etc.)
- `timeSkip` (default `true`): virtual-clock timer skipping; set to `false` or
  `CTRL_DOM_TIME_SKIP=0` for real-time timers.
- `compat` (default `"jsdom-30"`): `"jsdom-30"` matches Vitest's jsdom environment (omits
  `matchMedia` and `ResizeObserver` so jsdom polyfills install cleanly), `"jsdom-26"` matches
  `jest-environment-jsdom` 30, and `"modern"` exposes all implemented APIs.

See [README.md](../../README.md#vitest-pooling) for pooling options (`vitest-pool-fastforks`,
`vmThreads`, `sharedWorkers`), [docs/npm-readme.md](../../docs/npm-readme.md#time-skipping) for time
skipping, and [docs/deviations.md](../../docs/deviations.md) for the full API surface.

## VM pool details

Under `pool: "vmThreads"` or `"vmForks"`, `setupVM` creates a plain (non-contextified) vm global so
global lookups remain normal property loads, and teardown releases all per-file state cleanly. Note
Vitest's standard VM-pool caveat: `instanceof` fails for Node built-ins crossing realms (DOM
objects are unaffected).

Part of [ctrl-dom](../../README.md). MIT licensed; third-party notices in [NOTICE](../../NOTICE).
