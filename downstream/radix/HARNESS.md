# Radix Primitives downstream harness

What the Radix runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`radix-ui/primitives`](https://github.com/radix-ui/primitives)' Vitest `unit`
project: dialogs, menus, select, slider, toast, form, focus scope, dismissable layer,
`vitest-axe`/axe-core checks. Its tests are interaction-heavy, and its packages point `main` at
`src/index.ts`, so tests need no build.

```bash
pnpm downstream:radix --preset interactions   # 24 interaction-heavy packages
pnpm downstream:radix --files packages/react/form/ --modes ctrl-dom --grep 'explicit wiring'
```

## Setup

- `--install` filters to the root, `packages/**` and `internal/**` (Storybook and the Next.js SSR
  app are not needed).
- The installed @ctrl/dom links to the workspace root's React, React DOM and Vitest, which every
  package under `packages/` resolves.
- The wrapper config imports upstream's `vitest.config.mts` and picks the `unit` project. Run with
  `TZ=UTC`.

### Differences from what a user would write

- `environment: 'ctrl-dom'` in the ctrl-dom modes: upstream names jsdom, and the plugin only
  replaces an unset environment (a user would delete the line).
- `retry: 0` in every mode: upstream's `retry: 1` would hide intermittent failures on either
  engine. The jsdom baseline passes with 0.
- Radix never branches on `navigator.userAgent`, so the ctrl-dom modes keep @ctrl/dom's default
  options (URL `http://localhost:3000/`, the same as Vitest's jsdom environment).

### Vitest 4

Upstream is on Vitest 4.1, below the plugin's `vitest >=5` peer range, and `ctrlDom()` does not
support Vitest 4. The generated config keeps a small `vitest4(...)` wrapper that passes Vitest 4's
`experimental_defineCacheKeyGenerator` to `configureVitest` under the Vitest 5 name
`defineCacheKeyGenerator` (a no-op on Vitest 5). Without it the run stops at startup
(`t is not a function`). Nothing else is adapted.
