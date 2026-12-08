import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';
import { ctrlDom } from '@ctrl/dom/vitest';

export default defineProject({
  plugins: [ctrlDom({ testingLibrary: false })],
  test: {
    pool: fastForks(),
    name: '@ctrl/dom/vitest-environment',
    include: ['**/*.test.{ts,tsx}'],
    // Tests opt into the environment per file (`// @vitest-environment ctrl-dom`).
    environment: 'node',
    // Load the environment and @ctrl/dom natively (Node strips the TypeScript), as a published
    // package in node_modules would be. Inlined through Vite instead, every worker re-evaluates
    // ~100 modules through the module runner and the environment and test files each get their
    // own @ctrl/dom instance.
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
  },
});
