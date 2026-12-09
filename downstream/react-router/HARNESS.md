# React Router downstream harness

What the React Router runner does beyond the shared runner ([../README.md](../README.md): modes,
options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`remix-run/react-router`](https://github.com/remix-run/react-router)'s Jest project
of `packages/react-router`: route matching, data routers, `<Link>`/`<Form>` navigation through
`window.history`, fetchers, `useSubmit`/FormData, scroll restoration, SSR helpers.

```bash
node downstream/react-router/run.ts --files packages/react-router/__tests__/dom/data-browser-router-test.tsx --modes ctrl-dom-full --grep submitter
```

## Why React Router

Routing is what none of the other suites exercise: history (`pushState`, hash routing), link
click interception, form submission with submitters, `Request`/`FormData` round trips, and
`AbortSignal`s. It is also the only suite whose Jest runs in **native ESM mode**
(`node --experimental-vm-modules`, ESM config and test files, a setup file with top-level
`await`), so it loads @ctrl/dom-jest-environment and our bundles through Jest's vm-modules path.

## Setup

- `--install` filters to the root (Jest, Babel) and `{./packages/react-router}...`.
- The installed @ctrl/dom links to the React that `packages/react-router` resolves. The harness
  directory is inside that package (`packages/react-router/.ctrl-dom-harness/`), so the probe
  resolves React and Testing Library as a test file does.
- The wrapper config imports upstream's ESM `jest.config.js` and runs Jest as upstream's
  `pnpm test` does (`--experimental-vm-modules`), with `TZ=UTC`.
- manifest.json `exclude` lists files ignored in every mode: they import the package's build
  output, which the runner does not build, and fail to load on jsdom too (TRIAGE.md).

### Differences from what a user would write

- ctrl-dom-full: the `@testing-library/jest-dom` setup file becomes `@ctrl/dom/jest-dom`, because
  Jest resolves setup files without `moduleNameMapper`. React Router's `@jest-environment node`
  files (server runtime, SSR) load that setup file too; without the environment the published
  bridges load @ctrl/dom themselves, and the probe only checks that no DOM is installed.
