// testEnvironment for the react-aria downstream runner's ctrl-dom modes under `run.ts --triage`
// (fake-raf, no-pointer-event): a subclass of the installed
// @ctrl/dom-jest-environment, the way a user extends it. Without them the runner configures the
// installed package directly (`testEnvironment` / `preset: "@ctrl/dom"`) and never loads this file.
//
// run.ts copies it into checkout/.ctrl-dom-harness/, so `@ctrl/dom-jest-environment` resolves from
// the checkout's node_modules (the installed release), never from this workspace. It stays `.mjs`:
// Jest loads a testEnvironment through the project's `transform`, and upstream's @swc/jest
// compiles every `.(t|j)sx?` outside node_modules to CommonJS; a `.mjs` file matches no pattern,
// so Node 26 `require(esm)`s it as is.
//
// Triage shims (env CTRL_DOM_RA_TRIAGE): workarounds for jest-environment blockers already filed
// in TRIAGE.md (each with a repro), applied only to look past them. Reports made with them are
// labelled "-triage" and are NOT compatibility results.
import CtrlDomEnvironment from '@ctrl/dom-jest-environment';
import { createRequire } from 'node:module';

const triage = new Set((process.env.CTRL_DOM_RA_TRIAGE ?? '').split(',').filter(Boolean));

class TriageEnvironment extends CtrlDomEnvironment {
  constructor(config, context) {
    super(config, context);
    if (triage.has('fake-raf')) {
      // repros/window-raf-frame-task-lost-with-fake-timers.test.ts: jest-environment-node creates
      // its ModernFakeTimers (which snapshot the global's timer functions) before the window is
      // installed, so jest.useFakeTimers() never fakes requestAnimationFrame, and a frame
      // scheduled on a fake clock that is later uninstalled wedges @ctrl/dom's rAF batching.
      // The @jest/fake-timers the installed environment imports (the checkout's Jest).
      const { ModernFakeTimers } = createRequire(import.meta.resolve('@ctrl/dom-jest-environment'))(
        '@jest/fake-timers',
      );
      this.fakeTimersModern = new ModernFakeTimers({ config: config.projectConfig, global: this.global });
    }
    if (triage.has('no-pointer-event')) {
      // TRIAGE.md "PointerEvent exposed (jsdom 26 has none)": React Aria feature-detects
      // `typeof PointerEvent` and then listens for pointer events, while upstream tests written
      // against jsdom 26 fire mouse/touch events (or define PointerEvent via installPointerEvent).
      // Not a bug: this only measures how many failures come from that jsdom assumption.
      delete this.global.PointerEvent;
    }
  }
}

export default TriageEnvironment;
export const TestEnvironment = TriageEnvironment;
