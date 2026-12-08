import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';
import { ctrlDom } from '@ctrl/dom/vitest';

// The collector tests run on @ctrl/dom's environment: they drive its React, Testing Library and
// user-event packages, whose spans arrive on the "ctrl-dom:span" tracing channel. The runner tests
// start Vitest and Jest themselves on test/fixtures.
export default defineProject({
  plugins: [ctrlDom({ testingLibrary: false })],
  test: {
    pool: fastForks(),
    name: '@ctrl/sentry-tests',
    include: ['test/**/*.test.{ts,tsx}'],
    // One @ctrl/dom instance shared by the environment and the tests (see packages/react).
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
    environment: 'ctrl-dom',
  },
});
