/**
 * window.event — differential against jsdom.
 *
 * Spec:
 *   - window.event:  https://dom.spec.whatwg.org/#dom-window-event
 *   - [Replaceable]: https://webidl.spec.whatwg.org/#Replaceable
 */
import { describe } from "vitest";
import { differential, type AnyWindow } from "../../src/harness.ts";

describe("window.event — https://dom.spec.whatwg.org/#dom-window-event", () => {
  differential("is the event being dispatched, and undefined outside dispatch", (w) => {
    let during: unknown = null;
    w.document.body.addEventListener("click", (e: AnyWindow) => {
      during = w.event === e;
    });
    w.document.body.click();
    return { during, after: w.event };
  });

  differential("[Replaceable]: assigning defines an own data property with the new value", (w) => {
    w.event = 5;
    const { writable, enumerable, configurable } = Object.getOwnPropertyDescriptor(w, "event") ?? {};
    return { value: w.event, writable, enumerable, configurable };
  });
});
