// React's development JSX runtime as an ES module without a default export, published as
// `@ctrl/dom/vitest-environment/jsx-dev-runtime`: what ./jsx-runtime.ts is for `react/jsx-runtime`
// (the reason is there), for the `jsxDEV` calls a development JSX transform emits.
import { createRequire } from "node:module";
import type * as Runtime from "react/jsx-dev-runtime";

const react = createRequire(import.meta.url)("react/jsx-dev-runtime") as typeof Runtime;

export const Fragment: typeof Runtime.Fragment = react.Fragment;
export const jsxDEV: typeof Runtime.jsxDEV = react.jsxDEV;
