// React-level compat suite (react/**/*.test.tsx): the same files run in three projects.
//   compat:react-jsdom     environment jsdom + stock Testing Library (validates the expectations)
//   compat:react-ctrl-dom       environment ctrl-dom   + stock Testing Library (DOM swap only)
//   compat:react-ctrl-dom-full  environment ctrl-dom   + our packages aliased over @testing-library/*

export const include = ['react/**/*.test.{ts,tsx}'];

export const ourTestingLibrary = [
  { find: /^@testing-library\/react$/, replacement: '@ctrl/dom/react' },
  { find: /^@testing-library\/react\/pure$/, replacement: '@ctrl/dom/react/pure' },
  { find: /^@testing-library\/dom$/, replacement: '@ctrl/dom/testing-library' },
  { find: /^@testing-library\/user-event$/, replacement: '@ctrl/dom/user-event' },
  { find: /^@testing-library\/jest-dom\/vitest$/, replacement: '@ctrl/dom/jest-dom/vitest' },
  { find: /^@testing-library\/jest-dom\/matchers$/, replacement: '@ctrl/dom/jest-dom/matchers' },
  { find: /^@testing-library\/jest-dom$/, replacement: '@ctrl/dom/jest-dom' },
];
