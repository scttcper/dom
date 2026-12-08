import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';
import { include } from './vitest.react.shared.ts';

export default defineProject({
  test: {
    pool: fastForks(),
    name: 'compat:react-jsdom',
    include,
    environment: 'jsdom',
    setupFiles: ['./react/setup.ts'],
    env: { COMPAT_ENGINE: 'jsdom' },
  },
});
