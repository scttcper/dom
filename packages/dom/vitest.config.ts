import { join } from 'node:path';
import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';

const src = (p: string) => join(import.meta.dirname, 'src', p);

export default defineProject({
  // White-box unit tests in packages/dom/test/ import both src/ internals and @ctrl/dom, so
  // alias @ctrl/dom self-imports to src/ to keep a single module instance per worker.
  resolve: {
    alias: [
      { find: /^@ctrl\/dom$/, replacement: src('index.ts') },
      { find: /^@ctrl\/dom\/internal$/, replacement: src('internal.ts') },
      { find: /^@ctrl\/dom\/aria$/, replacement: src('aria/index.ts') },
      { find: /^@ctrl\/dom\/aria\/internal$/, replacement: src('aria/internal.ts') },
    ],
  },
  test: {
    pool: fastForks(),
    name: '@ctrl/dom',
    include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    exclude: [
      'test/{jest-dom,react,register,testing-library,user-event,vitest-environment}/**',
      'src/{jest-dom,react,register,testing-library,user-event,vitest-environment}/**',
    ],
  },
});
