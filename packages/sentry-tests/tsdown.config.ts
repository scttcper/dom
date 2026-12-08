import { defineConfig } from 'tsdown';
import { baseConfig } from '../../tsdown.base.ts';

export default defineConfig({
  ...baseConfig,
  entry: ['src/index.ts', 'src/vitest.ts', 'src/vitest-runner.ts', 'src/jest.ts', 'src/jest-runner.ts'],
});
