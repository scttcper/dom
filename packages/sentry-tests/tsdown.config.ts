import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/vitest.ts', 'src/vitest-runner.ts', 'src/jest.ts', 'src/jest-runner.ts'],
});
