// Wrapper Jest config for the Sentry downstream suite (driven by downstream/sentry/run.ts).
// Imports upstream's own root config (tests/js/createJestConfig.ts via jest.config.mjs) unchanged
// and only substitutes, per mode:
//
//   jsdom        upstream environment (instrumented subclass), everything else upstream's
//   ctrl-dom      testEnvironment -> @ctrl/dom-jest-environment (wrapped in @sentry/jest-environment's
//                factory, like upstream does with jsdom: harness/env-ctrl-dom.cjs); stock Testing Library
//   ctrl-dom-full     ctrl-dom + `preset: "@ctrl/dom"`, whose moduleNameMapper sends
//                @testing-library/{react,dom,user-event,jest-dom} to @ctrl/dom's CommonJS bundles
//   ctrl-dom-nohacks  ctrl-dom-full + harness/nohacks.ts after upstream's setup (EXPERIMENT: undoes the
//                jsdom-only speed hacks in tests/js/setup.ts)
//
// @ctrl/dom and @ctrl/dom-jest-environment are the published packages run.ts installs into the
// checkout's node_modules (downstream/release.ts), resolved by name from the checkout as Jest
// resolves a user's config: nothing here points into this repository's packages/ or release/.
// No upstream file is edited. Everything is read from environment variables set by run.ts.
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const checkout = process.env.CTRL_DOM_SENTRY_CHECKOUT;
const mode = process.env.CTRL_DOM_SENTRY_MODE;
const out = process.env.CTRL_DOM_SENTRY_OUT;
if (!checkout || !mode || !out) throw new Error('Run this config through downstream/sentry/run.ts');
const here = import.meta.dirname;

const upstream = (await import(pathToFileURL(path.join(checkout, 'jest.config.mjs')).href)).default;
const ctrlDom = mode !== 'jsdom';
const full = mode === 'ctrl-dom-full' || mode === 'ctrl-dom-nohacks';
const nohacks = mode === 'ctrl-dom-nohacks';
const reporter = process.env.CTRL_DOM_SENTRY_REPORTER === '1';

// ctrl-dom-full with every shim is `preset: "@ctrl/dom"`, as @ctrl/dom's README tells Jest users.
// A --shims subset (bisecting) maps only the named packages, with the installed preset's own entries.
const shims = (process.env.CTRL_DOM_SENTRY_SHIMS ?? 'react,dom,user-event,jest-dom').split(',');
const allShims = ['react', 'dom', 'user-event', 'jest-dom'].every((s) => shims.includes(s));
function shimSubset() {
  const preset = createRequire(path.join(checkout, 'package.json'))('@ctrl/dom/jest-preset');
  return Object.fromEntries(
    Object.entries(preset.moduleNameMapper).filter(([re]) =>
      shims.includes(/^\^@testing-library\/([a-z-]+)/.exec(re)?.[1]),
    ),
  );
}

const environment = ctrlDom ? path.join(here, 'env-ctrl-dom.cjs') : path.join(here, 'env-jsdom.cjs');

export default {
  ...upstream,
  ...(full && allShims ? { preset: '@ctrl/dom' } : {}),
  // One cache per mode: mappings differ, and warm-cache timings stay comparable.
  cacheDirectory: path.join(checkout, '.cache', 'ctrl-dom-downstream', mode),
  // Upstream names its own composition of jsdom (tests/js/sentry-test/jest-environment.cjs); the
  // ctrl-dom modes compose @ctrl/dom-jest-environment (the preset's testEnvironment) the same way.
  testEnvironment: environment,
  // Our resolver delegates to upstream's tests/js/jestWorkspaceResolver.cjs; it only resolves this
  // harness directory's bare imports from Sentry's tests/js and records receipts.
  resolver: path.join(here, 'resolver.cjs'),
  moduleNameMapper: {
    ...upstream.moduleNameMapper,
    ...(full && !allShims ? shimSubset() : {}),
  },
  setupFiles: [path.join(here, 'stash.cjs'), ...upstream.setupFiles],
  setupFilesAfterEnv: [
    path.join(here, 'probe.cjs'),
    ...upstream.setupFilesAfterEnv,
    ...(nohacks ? [path.join(here, 'nohacks.ts')] : []),
  ],
  // Upstream leaves node_modules/.pnpm/ (where a pnpm install of @ctrl/dom lands) untransformed;
  // downstream/release.ts installs into node_modules/.ctrl-dom/ instead, which upstream's pattern
  // does not cover. Without this SWC would recompile @ctrl/dom's bundles, which no user pays.
  transformIgnorePatterns: [...upstream.transformIgnorePatterns, ...(ctrlDom ? ['/node_modules/\\.ctrl-dom/'] : [])],
  testEnvironmentOptions: {
    ...upstream.testEnvironmentOptions,
    // Sentry's environment is built on jsdom 30 (@ctrl/dom-jest-environment otherwise defaults to the
    // jsdom-26 profile of jest-environment-jsdom 30, which has no PointerEvent).
    compat: 'jsdom-30',
    // Local harness: never send telemetry.
    sentryConfig: {
      ...upstream.testEnvironmentOptions?.sentryConfig,
      init: { ...upstream.testEnvironmentOptions?.sentryConfig?.init, dsn: false },
    },
  },
  // CTRL_DOM_SENTRY_REPORTER=1 (opt in, so a SENTRY_DSN in the shell never reports harness runs by
  // accident): @ctrl/sentry-tests' reporter and test runner, installed in the checkout by run.ts,
  // sending to SENTRY_DSN / SENTRY_SPOTLIGHT (packages/sentry-tests/README.md).
  reporters: ['default', ...(reporter ? ['@ctrl/sentry-tests/jest'] : [])],
  ...(reporter ? { testRunner: '@ctrl/sentry-tests/jest-runner' } : {}),
  // Scratch experiments (run.ts --scratch DIR): specs outside the checkout, resolved as if they
  // lived in tests/js (see resolver.cjs). Never used for reported results.
  ...(process.env.CTRL_DOM_SENTRY_SCRATCH
    ? {
        roots: [
          '<rootDir>/static/app/__mocks__',
          '<rootDir>/static/app/utils/__mocks__',
          process.env.CTRL_DOM_SENTRY_SCRATCH,
        ],
        testMatch: [path.join(process.env.CTRL_DOM_SENTRY_SCRATCH, '**/*.spec.tsx')],
        testPathIgnorePatterns: [],
      }
    : {}),
};
