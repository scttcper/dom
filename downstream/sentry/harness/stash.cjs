// setupFiles (first, ctrl-dom-nohacks only): keep references to the environment's own implementations of
// the globals that upstream's tests/js/setup.ts replaces with jsdom speed hacks, before it runs.
// harness/nohacks.ts restores them after upstream's setup.
"use strict";
const g = globalThis;
g[Symbol.for("ctrl-dom.sentry.originals")] = {
  getComputedStyle: g.getComputedStyle,
  IntersectionObserver: g.IntersectionObserver,
  ResizeObserver: g.ResizeObserver,
  setPointerCapture: g.HTMLElement?.prototype.setPointerCapture,
  getTotalLength: g.SVGElement?.prototype.getTotalLength,
  setImmediate: g.setImmediate,
  crypto: Object.getOwnPropertyDescriptor(g, "crypto"),
};
