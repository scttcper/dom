// Identity probe for the react-hook-form downstream runner. Prepended to upstream's
// setupFilesAfterEnv, so it runs first in every test file and fails the file when the wrong DOM,
// a @ctrl/dom other than the installed package, a second @ctrl/dom instance, a second React, or a
// non-substituted Testing Library is loaded. Each test file appends one receipt line to
// $CTRL_DOM_RHF_RECEIPTS, and after its tests one line to $CTRL_DOM_RHF_LOADS listing what it
// loaded from this repository outside the checkout (the runner checks both).
'use strict';
const { appendFileSync } = require('node:fs');

const mode = process.env.CTRL_DOM_RHF_MODE;
const repo = process.env.CTRL_DOM_RHF_REPO;
const checkout = process.env.CTRL_DOM_RHF_CHECKOUT;
/** The installed packages' real paths (downstream/release.ts installRelease). */
const installedDom = process.env.CTRL_DOM_RHF_DOM;
const installedJestEnvironment = process.env.CTRL_DOM_RHF_JEST_ENVIRONMENT;
const shims = (process.env.CTRL_DOM_RHF_SHIMS ?? '').split(',').filter(Boolean);
const g = globalThis;
const modules = g[Symbol.for('ctrl-dom.dom.modules')];
// Jest's `require('module')` is a stand-in; this is the worker's real one, whose cache holds what
// the worker loaded outside the test registry (the environment and the DOM it imported).
const outerCache = process.getBuiltinModule('node:module')._cache;
const testPath = expect.getState().testPath;
const receipt = {
  mode,
  testPath,
  userAgent: navigator.userAgent,
  documentConstructor: document.constructor.name,
  react: require.resolve('react'),
  reactDom: require.resolve('react-dom'),
  testingLibrary: {},
};
const fail = (message) => {
  receipt.error = message;
  appendFileSync(process.env.CTRL_DOM_RHF_RECEIPTS, JSON.stringify(receipt) + '\n');
  throw new Error(`[react-hook-form downstream probe] ${message}`);
};

if (mode === 'jsdom') {
  if (modules !== undefined || !/jsdom/.test(navigator.userAgent)) fail('jsdom mode is not running on jsdom');
} else {
  if (modules === undefined) fail('ctrl-dom mode is not running under @ctrl/dom-jest-environment');
  // The environment Jest loaded is the installed package (its entry is in the worker's cache).
  receipt.environment = Object.keys(outerCache).find((path) => path.startsWith(`${installedJestEnvironment}/`));
  if (receipt.environment === undefined)
    fail(`the installed @ctrl/dom-jest-environment (${installedJestEnvironment}) is not what Jest loaded`);
  // The test registry resolves @ctrl/dom to the installed package, whose bridge hands out the
  // instance whose window the environment installed: one @ctrl/dom per worker.
  receipt.dom = require.resolve('@ctrl/dom');
  if (!receipt.dom.startsWith(`${installedDom}/`))
    fail(`@ctrl/dom resolved to ${receipt.dom}, not the installed package`);
  const dom = require('@ctrl/dom');
  receipt.singleDomInstance =
    dom === modules.dom &&
    dom.Node === g.Node &&
    document instanceof dom.Document &&
    require('@ctrl/dom/internal') === modules.internal;
  if (!receipt.singleDomInstance) fail('two @ctrl/dom instances (environment vs test registry)');
}

for (const spec of [
  '@testing-library/react',
  '@testing-library/react/pure',
  '@testing-library/dom',
  '@testing-library/user-event',
  '@testing-library/jest-dom',
]) {
  try {
    receipt.testingLibrary[spec] = require.resolve(spec);
  } catch (error) {
    receipt.testingLibrary[spec] = `unresolved: ${error.message.split('\n')[0]}`;
  }
}
if (mode === 'ctrl-dom-full') {
  for (const [spec, value] of Object.entries(receipt.testingLibrary)) {
    const pkg = /^@testing-library\/([a-z-]+)/.exec(spec)[1];
    const ours = value.startsWith(`${installedDom}/dist/`);
    if (shims.includes(pkg) !== ours)
      fail(`${spec} resolved to ${value} (expected ${shims.includes(pkg) ? "the installed @ctrl/dom's" : 'stock'})`);
  }
}

// One React: render a hook through @testing-library/react (ours in ctrl-dom-full) with the React the
// tests import. A second React/react-dom copy fails here with "Invalid hook call".
{
  const React = require('react');
  const { renderHook, cleanup } = require('@testing-library/react/pure');
  const previous = g.IS_REACT_ACT_ENVIRONMENT;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const { result } = renderHook(() => React.useState(42));
    receipt.singleReact = result.current[0] === 42;
  } catch (error) {
    receipt.singleReact = false;
    receipt.reactError = String(error && error.message);
  } finally {
    cleanup();
    g.IS_REACT_ACT_ENVIRONMENT = previous;
  }
  if (!receipt.singleReact) fail(`React instance check failed: ${receipt.reactError}`);
}

appendFileSync(process.env.CTRL_DOM_RHF_RECEIPTS, JSON.stringify(receipt) + '\n');

// After the file's tests, everything loaded is known: the test registry (Jest's `require.cache`
// lists it) and the worker's own modules. None may come from this repository outside the checkout
// (our TypeScript sources, per-package dist files), and with every --shims package ctrl-dom-full
// must not load a stock Testing Library module, even indirectly.
afterAll(() => {
  const registry = Object.keys(require.cache);
  const loads = {
    mode,
    testPath,
    workspace: [...new Set([...registry, ...Object.keys(outerCache)])].filter(
      (path) => path.startsWith(`${repo}/`) && !path.startsWith(`${checkout}/`),
    ),
  };
  if (mode === 'ctrl-dom-full')
    loads.stockTestingLibrary = registry.filter((path) =>
      /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\//.test(path),
    );
  appendFileSync(process.env.CTRL_DOM_RHF_LOADS, JSON.stringify(loads) + '\n');
});
