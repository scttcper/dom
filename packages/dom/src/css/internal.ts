// Fast internal CSS API for @ctrl/dom/aria, @ctrl/dom/testing-library, @ctrl/dom/jest-dom, @ctrl/dom/user-event
// and src/html. Works on NodeImpl, allocates nothing on cache hits (per-element StyleRecord in
// NodeCache, stamped with Document._version / Document._styleVersion), and with no author
// style sheets reduces to inline-style + UA-default checks without rule matching.
//
// Hooks for src/html (<style>/<link>) are registered by src/css/index.ts through
// `styleSheetHooks`; they are also exported here for direct use.

export {
  hasAuthorStyles,
  isDisplayNone,
  isDisplayNoneInclusive,
  computedDisplay,
  styledDisplay,
  computedVisibility,
  isVisibilityHidden,
  pointerEvents,
  pointerEventsNone,
  computedValue,
  pseudoContent,
  uaDisplay,
  currentStyleVersion,
  setComputedColorMode,
} from './cascade.ts';
export {
  createOwnerSheet as styleElementSheet,
  removeOwnerSheet,
  createLinkSheet,
  registerOwnerSheet,
  unregisterOwnerSheet,
  styleSheetsOf,
  adoptedStyleSheetsOf,
  setAdoptedStyleSheets,
} from './stylesheets.ts';
export { matchMediaText, parseMediaQueryList, evaluateMediaQueryList, type MediaEnvironment } from './media.ts';
export { getComputedStyle } from './computed.ts';
export { DeclBlock, parseDeclBlock } from './declarations.ts';
export { canonicalColor } from './colors.ts';
