# React Aria downstream harness

What the React Aria runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`adobe/react-spectrum`](https://github.com/adobe/react-spectrum)'s Jest suite for
`react-aria` (hooks; the former `@react-aria/*` packages' tests now live in
`packages/react-aria/test`) and `react-aria-components`.

```sh
pnpm downstream:react-aria --preset interactions   # react-aria/test/{interactions,focus,selection}
node downstream/react-aria/run.ts --files packages/react-aria-components/test/Menu.test.tsx --modes ctrl-dom-full --grep "click outside"
```

Preset and `--files` entries are Jest path patterns.

## Setup

- `--install` runs `yarn workspaces focus` with upstream's exact Yarn (`.yarn/releases`),
  immutable lockfile, lifecycle scripts off, on the workspaces manifest.json lists (RAC,
  react-aria, react-stately, `@react-stately/flags`, the Spectrum Provider some tests render, both
  test-utils, icon workspaces). Then upstream's root `postinstall` (patch-package and generated
  icons).
- The wrapper config `require`s upstream's `jest.config.js` and drops `projects` (it would reload
  upstream's own config) and its junit `reporters`. Upstream's resolver (`lib/jestResolver.js`)
  runs inside the harness's resolver.
- Run with upstream's `yarn test` env (`STRICT_MODE=1 VIRT_ON=1`).
- The Testing Library bundles live in `node_modules`, which upstream's `transformIgnorePatterns`
  exclude, so Jest loads them as published, without SWC.

### Differences from what a user would write

- Both ctrl-dom modes, forced by upstream: `moduleNameMapper` entries for `@ctrl/dom` and its
  subpaths, generated from the installed package's `exports` (`require` targets). Upstream's
  resolver deletes `exports` from every package but React Aria's, Spectrum's and Stately's, so
  Jest would otherwise resolve `@ctrl/dom` to its ES module `main` and find none of the subpaths
  the bundles `require`. A user with upstream's resolver needs the same entries.

## Caveats

- Upstream's suite targets jsdom 26, which lacks `PointerEvent`, `DragEvent`/`DataTransfer` and
  `CSS`. React Aria feature-detects these, so exposing them changes code paths. The environment's
  default `compat` profile (`jsdom-26`) leaves `PointerEvent` out for that reason.
- Upstream patches user-event (`.yarn/patches`: dispatch `new Event('change')` in
  `prepareDocument`, follow focus into iframes in `getActiveElement`); ctrl-dom-full replaces the
  patched package with ours.
- Third-party add-ons such as shadow-dom-testing-library reach into
  `@testing-library/dom/dist/role-helpers` whatever the mapping says; the stock guard counts only
  imports of a substituted package or its public subpaths.
- Upstream's `.nvmrc` pins Node 24; every mode runs on the runner's Node 26 (required by
  @ctrl/dom-jest-environment), jsdom included.
