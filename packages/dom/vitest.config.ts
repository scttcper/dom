import { defineProject } from 'vitest/config';
import { fastForks } from 'vitest-pool-fastforks';

export default defineProject({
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
