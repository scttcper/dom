# React Hook Form downstream harness

What the React Hook Form runner does beyond the shared runner ([../README.md](../README.md):
modes, options, guards, output). How to run it and its latest results: [README.md](README.md).

Runs upstream [`react-hook-form/react-hook-form`](https://github.com/react-hook-form/react-hook-form)'s
Jest `Web` project: `register`, `Controller`/`useController`, `useFieldArray`, `useWatch`,
`useFormState`, `handleSubmit`, validation, resolvers.

```bash
node downstream/react-hook-form/run.ts --files src/__tests__/useForm/register.test.tsx --modes ctrl-dom --grep 'disabled'
```

## Why React Hook Form

The component-library suites (Base UI, Radix, React Aria) drive widgets through pointer and
keyboard events. React Hook Form drives *native form controls* through refs: it reads
`checked`/`value`/`files`/`selectedOptions`/`attributes` straight off the DOM, registers
uncontrolled inputs, and validates on `input`/`blur`/`submit`. It is also one of the most
installed React libraries. Jest 30, pnpm, no build step (tests import `src/`).

## Setup

- `--install` runs the pnpm manifest.json names (upstream has no `packageManager` field; it is
  what upstream's CI action installs).
- The wrapper config `require`s upstream's `scripts/jest/jest.config.js` and picks the `Web`
  project (upstream's `TEST_ENV=web`; the `Server` project runs on `testEnvironment: node`).
  Upstream's `scripts/jest/setup.ts` imports `@testing-library/jest-dom`, which the preset maps.
- The environment and the bundles are plain `.js`/`.cjs` under `node_modules`, which upstream's
  SWC transform (`^.+\.tsx?$`) leaves alone; the environment loads the DOM once per worker,
  natively.

### Differences from what a user would write

- jsdom mode runs upstream's `jest-fixed-jsdom` (jest-environment-jsdom plus Node's fetch,
  Request, Response, streams and TextEncoder). The ctrl-dom modes add `nodeFetch: true` to
  upstream's `testEnvironmentOptions`: the one option a user moving off jest-fixed-jsdom adds.
