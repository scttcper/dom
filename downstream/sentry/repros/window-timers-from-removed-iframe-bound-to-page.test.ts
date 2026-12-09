/**
 * Downstream repro (Sentry: views/explore/replays/details.spec.tsx "ReplayDetails starts the next
 * replay paused when switching to a cached replay", new upstream test after 503ad2e4; fails in
 * ctrl-dom and ctrl-dom-full).
 *
 * rrweb's Replayer schedules through `getImplementation('setTimeout')`
 * (@sentry/rrweb 2.48 dist/canvas-manager-*.cjs `getImplementation$1`): it appends a hidden
 * sandbox iframe, takes `sandbox.contentWindow.setTimeout.bind(window)`, then removes the iframe.
 * Its first-snapshot poster (`setTimeout(() => { ...; this.iframe.contentWindow?.scrollTo(...) }, 1)`,
 * rrweb src/replay/index.ts) is scheduled through that function.
 *
 * - jsdom 30 ignores `this`: every Window's setTimeout closes over its own window
 *   (browser/Window.js `timerInitializationSteps(..., { methodContext: window })`) and returns 0
 *   without scheduling once that window's document is destroyed, which removing the iframe does.
 *   rrweb's timers never fire on jsdom, so the replayer iframe's `scrollTo` is never called.
 * - @ctrl/dom follows WebIDL (an operation on a global uses its `this`,
 *   https://webidl.spec.whatwg.org/#dfn-create-operation-function step 2.1; docs/deviations.md
 *   "Window operations accept the host global"), as browsers do: the timer is scheduled on the
 *   page window and fires. The poster then calls the replayer iframe window's `scrollTo`, which the
 *   jsdom-30 compat profile reports as jsdom does ("Not implemented: Window's scrollTo() method",
 *   window/not-implemented.ts); Sentry mocks `scrollTo` only on the top window (tests/js/setup.ts),
 *   and jest-fail-on-console fails the test on that console.error.
 *
 * Category: the test depends on a jsdom quirk (timers taken from a removed iframe are dead). Our
 * behavior is the browser's.
 * Owner: window (timers / not-implemented reporting).
 */
import { describe, expect, test } from "vitest";
import { engines } from "../../lib/engines.ts";

// Open on ctrl-dom (TRIAGE.md #21): our behavior is the browser's.
describe.each([
  ["jsdom", test],
  ["ctrl-dom", test.fails],
] as const)(
  "setTimeout taken from a removed iframe and bound to the page global (rrweb getImplementation) [%s]",
  (engine, it) => {
    it("the callback never runs once the sandbox iframe is removed", async () => {
      const window = engines[engine]();
      const { document } = window;
      const sandbox = document.createElement("iframe");
      sandbox.hidden = true;
      document.head.appendChild(sandbox);
      const sandboxSetTimeout = sandbox.contentWindow.setTimeout.bind(window);
      document.head.removeChild(sandbox);

      const calls: number[] = [];
      sandboxSetTimeout(() => calls.push(1), 1);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(calls).toEqual([]);
    });
  },
);
