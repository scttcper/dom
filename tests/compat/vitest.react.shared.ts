import { fileURLToPath } from 'node:url';

// React-level compat suite (react/**/*.test.tsx): the same files run in three projects.
//   compat:react-jsdom     environment jsdom + stock Testing Library (validates the expectations)
//   compat:react-ctrl-dom       environment ctrl-dom   + stock Testing Library (DOM swap only)
//   compat:react-ctrl-dom-full  environment ctrl-dom   + our packages aliased over @testing-library/*

const pkg = (p: string) => fileURLToPath(new URL(`../../packages/dom/src/${p}`, import.meta.url));

export const include = ['react/**/*.test.{ts,tsx}'];

export const ourTestingLibrary = [
  { find: /^@testing-library\/react$/, replacement: pkg('react/index.ts') },
  { find: /^@testing-library\/react\/pure$/, replacement: pkg('react/pure.ts') },
  { find: /^@testing-library\/dom$/, replacement: pkg('testing-library/index.ts') },
  { find: /^@testing-library\/user-event$/, replacement: pkg('user-event/index.ts') },
  { find: /^@testing-library\/jest-dom\/vitest$/, replacement: pkg('jest-dom/vitest.ts') },
  { find: /^@testing-library\/jest-dom\/matchers$/, replacement: pkg('jest-dom/matchers.ts') },
  { find: /^@testing-library\/jest-dom$/, replacement: pkg('jest-dom/index.ts') },
];
