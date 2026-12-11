/**
 * Element pointer capture — differential against jsdom, which (from 31.1) models one mouse,
 * pointerId 1, with its buttons up, and never takes capture.
 *
 * Spec: Pointer Events
 *   - setPointerCapture:     https://w3c.github.io/pointerevents/#dom-element-setpointercapture
 *   - releasePointerCapture: https://w3c.github.io/pointerevents/#dom-element-releasepointercapture
 *   - hasPointerCapture:     https://w3c.github.io/pointerevents/#dom-element-haspointercapture
 *
 * Libraries call `setPointerCapture(event.pointerId)` from pointerdown handlers (sliders, drag
 * handles), and setup files stub it with `??=`, which keeps a real one.
 */
import { describe } from "vitest";
import { differential, type AnyWindow } from "../../src/harness.ts";

function outcome(fn: () => unknown): unknown {
  try {
    return { returned: fn() ?? null };
  } catch (e) {
    return { threw: (e as Error).name, message: (e as Error).message };
  }
}

describe("pointer capture — https://w3c.github.io/pointerevents/#dom-element-setpointercapture", () => {
  differential("setPointerCapture: step 1 throws NotFoundError for any pointer but the mouse's (pointerId 1)", (w) => {
    const el = w.document.body.appendChild(w.document.createElement("div"));
    return [1, 2, 0, -1, "1", 1.9].map((id) => outcome(() => el.setPointerCapture(id)));
  });

  differential("setPointerCapture: step 2 throws InvalidStateError on a disconnected element", (w) => {
    const el: AnyWindow = w.document.createElement("div");
    return [outcome(() => el.setPointerCapture(1)), outcome(() => el.setPointerCapture(2))];
  });

  differential("releasePointerCapture checks the pointer only; hasPointerCapture is always false", (w) => {
    const el: AnyWindow = w.document.createElement("div");
    return {
      release: [1, 2].map((id) => outcome(() => el.releasePointerCapture(id))),
      has: [1, 2].map((id) => el.hasPointerCapture(id)),
    };
  });

  differential("each method requires its argument", (w) => {
    const el = w.document.body;
    return ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"].map((name) => [
      el[name].length,
      (outcome(() => el[name]()) as { threw?: string }).threw,
    ]);
  });
});
