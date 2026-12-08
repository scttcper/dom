import { join } from 'node:path';
import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';
import { ctrlDom } from '@ctrl/dom/vitest';

// The ported suites run on @ctrl/dom (@ctrl/dom/vitest-environment) with @ctrl/dom/jest-dom matchers.
// test/differential/stock.test.tsx opts into jsdom per file (the stock oracle).
export default defineProject({
  plugins: [ctrlDom({ testingLibrary: false })],
  test: {
    pool: fastForks(),
    name: '@ctrl/dom/react',
    include: ['**/*.test.{ts,tsx}'],
    globals: true,
    // Share ONE @ctrl/dom instance between @ctrl/dom/vitest-environment and the tests: load @ctrl/dom and
    // the environment natively instead of letting Vite inline a second copy. Other workspace
    // sources stay inlined so vi.mock still reaches their imports.
    server: {
      deps: {
        external: [
          /\/packages\/dom\/(?:dist\/(?:dom|bridge|vitest-environment|register)\/|src\/(?!aria|jest-dom|react|testing-library|user-event))/,
        ],
      },
    },
    environment: 'ctrl-dom',
    setupFiles: [join(import.meta.dirname, 'setup.ts')],
    // Failure messages are compared as text (inline snapshots, oracle files): no colors, though
    // CI's environment turns them on in Vitest's workers (an agent's turns them off).
    env: { CTRL_DOM_STACK: 'ctrl-dom', NO_COLOR: '1' },
  },
});
