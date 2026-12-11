// React's JSX runtime as an ES module without a default export, published as
// `@ctrl/dom/vitest-environment/jsx-runtime`. The ctrlDom() plugin (./plugin.ts, `jsxRuntime`)
// resolves `react/jsx-runtime` here for test and application code.
//
// Vitest loads a CommonJS dependency through Node and hands the code it transforms a Proxy over
// the namespace, so that default and named imports both work (vitest's module-evaluator,
// `shouldInterop`: any module that is not `.mjs` and has a `default`). React's JSX runtime is
// CommonJS, so every element a test or component creates called `jsx` through that Proxy's `get`
// trap: 3.5% of the CPU of Base UI's suite, and a hooks-heavy render is 8% faster without it.
// A module with only named exports gets no Proxy.
import { createRequire } from "node:module";
import type * as Runtime from "react/jsx-runtime";

const react = createRequire(import.meta.url)("react/jsx-runtime") as typeof Runtime;

export const Fragment: typeof Runtime.Fragment = react.Fragment;
export const jsx: typeof Runtime.jsx = react.jsx;
export const jsxs: typeof Runtime.jsxs = react.jsxs;
