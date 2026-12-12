/**
 * EventTarget: adding/removing listeners and listener options.
 *
 * Spec: DOM Standard §2.7 "Interface EventTarget"
 *   https://dom.spec.whatwg.org/#interface-eventtarget
 *   https://dom.spec.whatwg.org/#add-an-event-listener
 *   https://dom.spec.whatwg.org/#remove-an-event-listener
 *   https://dom.spec.whatwg.org/#concept-flatten-options
 *   https://dom.spec.whatwg.org/#default-passive-value
 *   https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke
 *   https://dom.spec.whatwg.org/#abortsignal-abort-algorithms
 *
 * Mostly ported from WPT dom/events (links per describe block); original assertions kept. The
 * long-chain blocks at the end are ours: they cross the length at which listeners.ts indexes a
 * chain (CHAIN_INDEX_THRESHOLD) and drops the index again (CHAIN_INDEX_DOWNGRADE).
 */
import { beforeEach, describe, expect, onTestFinished, test } from "vitest";
import {
  createWindow,
  CustomEvent,
  Event,
  EventTarget,
  type Document,
  type HTMLElement,
  type Window,
} from "../../src/index.ts";
import { listenerCount } from "../../src/internal.ts";
import { $listeners } from "../../src/keys.ts";
import { typeIdOf, type ListenerType } from "../../src/events/listeners.ts";

let window: Window;
let document: Document;

beforeEach(() => {
  window = createWindow();
  onTestFinished(() => window.close());
  document = window.document;
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventTarget-constructible.any.js
describe("EventTarget constructor — https://dom.spec.whatwg.org/#dom-eventtarget-eventtarget", () => {
  test("a constructed EventTarget can be used as expected", () => {
    const target = new EventTarget();
    const event = new Event("foo", { bubbles: true, cancelable: false });
    let callCount = 0;
    function listener(e: Event) {
      expect(e).toBe(event);
      ++callCount;
    }
    target.addEventListener("foo", listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(1);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
    target.removeEventListener("foo", listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
  });

  test("a constructed EventTarget implements dispatch correctly (target, currentTarget, composedPath)", () => {
    const target = new EventTarget();
    const event = new Event("foo");
    function listener(e: Event) {
      expect(e).toBe(event);
      expect(e.target).toBe(target);
      expect(e.currentTarget).toBe(target);
      expect(e.composedPath()).toEqual([target]);
    }
    target.addEventListener("foo", listener, { once: true });
    target.dispatchEvent(event);
    expect(event.target).toBe(target);
    expect(event.currentTarget).toBeNull();
    expect(event.composedPath()).toEqual([]);
  });

  test("EventTarget can be subclassed", () => {
    class NicerEventTarget extends EventTarget {
      on(type: string, fn: (e: Event) => void) {
        this.addEventListener(type, fn);
      }
      off(type: string, fn: (e: Event) => void) {
        this.removeEventListener(type, fn);
      }
      dispatch(type: string, detail: unknown) {
        this.dispatchEvent(new CustomEvent(type, { detail }));
      }
    }
    const target = new NicerEventTarget();
    const detail = "some data";
    let callCount = 0;
    function listener(e: Event) {
      expect((e as CustomEvent).detail).toBe(detail);
      ++callCount;
    }
    target.on("foo", listener);
    target.dispatch("foo", detail);
    expect(callCount).toBe(1);
    target.dispatch("foo", detail);
    expect(callCount).toBe(2);
    target.off("foo", listener);
    target.dispatch("foo", detail);
    expect(callCount).toBe(2);
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventTarget-addEventListener.any.js
// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventTarget-removeEventListener.any.js
// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventTarget-add-remove-listener.any.js
describe("addEventListener / removeEventListener — https://dom.spec.whatwg.org/#dom-eventtarget-addeventlistener", () => {
  test("add step 3: a null callback is ignored and returns undefined", () => {
    const et = new EventTarget();
    expect(et.addEventListener("x", null, false)).toBeUndefined();
    expect(et.addEventListener("x", null, true)).toBeUndefined();
    expect(et.addEventListener("x", null)).toBeUndefined();
    expect(et[$listeners] ?? null).toBeNull();
  });

  test("removing a null event listener succeeds", () => {
    expect(window.removeEventListener("x", null, false)).toBeUndefined();
    expect(window.removeEventListener("x", null, true)).toBeUndefined();
    expect(window.removeEventListener("x", null)).toBeUndefined();
  });

  test("removing an event listener without explicit capture arg succeeds", () => {
    function listener(evt: Event) {
      evt.preventDefault();
      return false;
    }
    const et = new EventTarget();
    et.addEventListener("x", listener, false);
    expect(et.dispatchEvent(new Event("x", { cancelable: true }))).toBe(false);
    et.removeEventListener("x", listener);
    expect(et.dispatchEvent(new Event("x", { cancelable: true }))).toBe(true);
  });

  test("add step 5: the same (type, callback, capture) is only added once", () => {
    const et = new EventTarget();
    let count = 0;
    const fn = () => count++;
    et.addEventListener("x", fn);
    et.addEventListener("x", fn);
    et.addEventListener("x", fn, { passive: true, once: true });
    et.dispatchEvent(new Event("x"));
    expect(count).toBe(1);
    et.addEventListener("x", fn, true);
    et.dispatchEvent(new Event("x"));
    expect(count).toBe(3);
  });

  test("a non-object, non-null callback throws TypeError", () => {
    const et = new EventTarget();
    expect(() => et.addEventListener("x", 42 as never)).toThrow(TypeError);
    expect(() => et.removeEventListener("x", "nope" as never)).toThrow(TypeError);
  });

  test("addEventListener requires two arguments", () => {
    const et = new EventTarget();
    expect(() => (et.addEventListener as (t: string) => void)("x")).toThrow(TypeError);
  });

  test("the listener map stays absent until the first listener (zero-cost fast path); removed listeners never run", () => {
    const et = document.createElement("div");
    expect(et[$listeners] ?? null).toBeNull();
    let count = 0;
    const fn = () => count++;
    et.addEventListener("a", fn);
    et.addEventListener("b", fn, true);
    expect(et[$listeners] ?? null).not.toBeNull();
    et.removeEventListener("a", fn);
    et.removeEventListener("b", fn, true);
    et.dispatchEvent(new Event("a"));
    et.dispatchEvent(new Event("b"));
    expect(count).toBe(0);
  });

  test("the event type is converted to a string", () => {
    const et = new EventTarget();
    let called = false;
    et.addEventListener(1 as unknown as string, () => (called = true));
    et.dispatchEvent(new Event("1"));
    expect(called).toBe(true);
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventListenerOptions-capture.html
describe("capture option — https://dom.spec.whatwg.org/#concept-flatten-options", () => {
  function testCaptureValue(captureValue: unknown, expectedValue: number) {
    let handlerPhase: number | undefined;
    const handler = (e: Event) => {
      expect(handlerPhase).toBeUndefined();
      handlerPhase = e.eventPhase;
    };
    document.addEventListener("test", handler, captureValue as boolean);
    document.body!.dispatchEvent(new Event("test", { bubbles: true }));
    document.removeEventListener("test", handler, captureValue as boolean);
    document.body!.dispatchEvent(new Event("test", { bubbles: true }));
    expect(handlerPhase, `capture value ${JSON.stringify(captureValue)}`).toBe(expectedValue);
  }

  test("capture boolean is honored", () => {
    testCaptureValue(true, Event.CAPTURING_PHASE);
    testCaptureValue(false, Event.BUBBLING_PHASE);
    testCaptureValue(null, Event.BUBBLING_PHASE);
    testCaptureValue(undefined, Event.BUBBLING_PHASE);
    testCaptureValue(2.3, Event.CAPTURING_PHASE);
    testCaptureValue(-1000.3, Event.CAPTURING_PHASE);
    testCaptureValue(NaN, Event.BUBBLING_PHASE);
    testCaptureValue(+0.0, Event.BUBBLING_PHASE);
    testCaptureValue(-0.0, Event.BUBBLING_PHASE);
    testCaptureValue("", Event.BUBBLING_PHASE);
    testCaptureValue("AAAA", Event.CAPTURING_PHASE);
  });

  test("capture option is honored", () => {
    testCaptureValue({}, Event.BUBBLING_PHASE);
    testCaptureValue({ capture: true }, Event.CAPTURING_PHASE);
    testCaptureValue({ capture: false }, Event.BUBBLING_PHASE);
    testCaptureValue({ capture: 2 }, Event.CAPTURING_PHASE);
    testCaptureValue({ capture: 0 }, Event.BUBBLING_PHASE);
  });

  test("both addEventListener and removeEventListener read the capture option", () => {
    let supportsCapture = false;
    const options = {
      get capture() {
        supportsCapture = true;
        return false;
      },
      get dummy() {
        throw new Error("dummy value getter invoked");
      },
    };
    document.addEventListener("test_event", null, options);
    expect(supportsCapture).toBe(true);
    supportsCapture = false;
    document.removeEventListener("test_event", null, options);
    expect(supportsCapture).toBe(true);
  });

  test("equivalence of option values between add and remove", () => {
    function testOptionEquality(addOptionValue: unknown, removeOptionValue: unknown, expectedEquality: boolean) {
      let handlerInvoked = false;
      const handler = () => {
        expect(handlerInvoked).toBe(false);
        handlerInvoked = true;
      };
      document.addEventListener("test", handler, addOptionValue as boolean);
      document.removeEventListener("test", handler, removeOptionValue as boolean);
      document.body!.dispatchEvent(new Event("test", { bubbles: true }));
      expect(!handlerInvoked).toBe(expectedEquality);
      document.removeEventListener("test", handler, addOptionValue as boolean);
    }
    testOptionEquality({}, false, true);
    testOptionEquality({ capture: false }, false, true);
    testOptionEquality(true, { capture: true }, true);
    testOptionEquality({ capture: null }, undefined, true);
    testOptionEquality({ capture: true }, { dummy: false, capture: 1 }, true);
    testOptionEquality({ dummy: true }, false, true);
    testOptionEquality(true, false, false);
    testOptionEquality(true, { capture: false }, false);
    testOptionEquality({}, true, false);
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/AddEventListenerOptions-once.any.js
describe("once option — https://dom.spec.whatwg.org/#dom-addeventlisteneroptions-once", () => {
  test("a once listener is invoked only once", () => {
    let invokedOnce = false;
    let invokedNormal = false;
    const handlerOnce = () => (invokedOnce = true);
    const handlerNormal = () => (invokedNormal = true);
    const et = new EventTarget();
    et.addEventListener("test", handlerOnce, { once: true });
    et.addEventListener("test", handlerNormal);
    et.dispatchEvent(new Event("test"));
    expect(invokedOnce).toBe(true);
    expect(invokedNormal).toBe(true);
    invokedOnce = false;
    invokedNormal = false;
    et.dispatchEvent(new Event("test"));
    expect(invokedOnce).toBe(false);
    expect(invokedNormal).toBe(true);
  });

  test("inner invoke step 2.5: a once listener is removed before it runs, so nested dispatches skip it", () => {
    const et = new EventTarget();
    let invokedCount = 0;
    function handler() {
      invokedCount++;
      if (invokedCount === 1) et.dispatchEvent(new Event("test"));
    }
    et.addEventListener("test", handler, { once: true });
    et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(1);

    invokedCount = 0;
    function handler2() {
      invokedCount++;
      if (invokedCount === 1) et.addEventListener("test", handler2, { once: true });
      if (invokedCount <= 2) et.dispatchEvent(new Event("test"));
    }
    et.addEventListener("test", handler2, { once: true });
    et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(2);
  });

  test("once listeners are added / removed like normal listeners", () => {
    let invokedCount = 0;
    const handler = () => invokedCount++;
    const et = new EventTarget();
    et.addEventListener("test", handler, { once: true });
    et.addEventListener("test", handler);
    et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(1);
    invokedCount = 0;
    et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(0);
    invokedCount = 0;
    et.addEventListener("test", handler, { once: true });
    et.removeEventListener("test", handler);
    et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(0);
  });

  test("multiple once listeners are each invoked even when stopImmediatePropagation is set", () => {
    const et = new EventTarget();
    let invokedCount = 0;
    for (let n = 4; n > 0; n--) {
      et.addEventListener(
        "test",
        (e) => {
          invokedCount++;
          e.stopImmediatePropagation();
        },
        { once: true },
      );
    }
    for (let n = 4; n > 0; n--) et.dispatchEvent(new Event("test"));
    expect(invokedCount).toBe(4);
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/AddEventListenerOptions-passive.any.js
describe("passive option — https://dom.spec.whatwg.org/#dom-addeventlisteneroptions-passive", () => {
  test("only addEventListener reads the passive option", () => {
    let supportsPassive = false;
    const options = {
      get passive() {
        supportsPassive = true;
        return false;
      },
      get dummy() {
        throw new Error("dummy value getter invoked");
      },
    };
    const et = new EventTarget();
    et.addEventListener("test_event", null, options);
    expect(supportsPassive).toBe(true);
    supportsPassive = false;
    et.removeEventListener("test_event", null, options as never);
    expect(supportsPassive).toBe(false);
  });

  function testPassiveValue(
    optionsValue: unknown,
    expectedDefaultPrevented: boolean,
    existing?: EventTarget,
    viaReturnValue = false,
  ) {
    let defaultPrevented: boolean | undefined;
    const handler = (e: Event) => {
      expect(e.defaultPrevented).toBe(false);
      if (viaReturnValue) e.returnValue = false;
      else e.preventDefault();
      defaultPrevented = e.defaultPrevented;
    };
    const et = existing ?? new EventTarget();
    et.addEventListener("test", handler, optionsValue as boolean);
    const uncanceled = et.dispatchEvent(new Event("test", { bubbles: true, cancelable: true }));
    expect(defaultPrevented, JSON.stringify(optionsValue)).toBe(expectedDefaultPrevented);
    expect(uncanceled).toBe(!expectedDefaultPrevented);
    et.removeEventListener("test", handler, optionsValue as boolean);
  }

  test("preventDefault is ignored if-and-only-if the passive option is true", () => {
    testPassiveValue(undefined, true);
    testPassiveValue({}, true);
    testPassiveValue({ passive: false }, true);
    testPassiveValue({ passive: true }, false);
    testPassiveValue({ passive: 0 }, true);
    testPassiveValue({ passive: 1 }, false);
  });

  test("returnValue = false is ignored if-and-only-if the passive option is true", () => {
    testPassiveValue(undefined, true, undefined, true);
    testPassiveValue({}, true, undefined, true);
    testPassiveValue({ passive: false }, true, undefined, true);
    testPassiveValue({ passive: true }, false, undefined, true);
    testPassiveValue({ passive: 0 }, true, undefined, true);
    testPassiveValue({ passive: 1 }, false, undefined, true);
  });

  test("passive behavior of one listener is unaffected by other listeners", () => {
    function withOthers(optionsValue: unknown, expected: boolean) {
      let invoked1 = false;
      let invoked2 = false;
      const dummy1 = () => (invoked1 = true);
      const dummy2 = () => (invoked2 = true);
      const et = new EventTarget();
      et.addEventListener("test", dummy1, { passive: true });
      et.addEventListener("test", dummy2);
      testPassiveValue(optionsValue, expected, et);
      expect(invoked1).toBe(true);
      expect(invoked2).toBe(true);
    }
    withOthers({}, true);
    withOthers({ passive: false }, true);
    withOthers({ passive: true }, false);
  });

  test.each([
    [{ capture: true }, { capture: false, passive: false }, 2],
    [{ capture: true }, { passive: true }, 2],
    [{}, { passive: false }, 1],
    [{ passive: true }, { passive: false }, 1],
    [undefined, { passive: true }, 1],
    [{ capture: true, passive: false }, { capture: true, passive: true }, 1],
  ] as const)(
    "passive does not distinguish listeners: adding %j and %j invokes the listener %i time(s)",
    (firstOptions, secondOptions, expectedCount) => {
      let invocationCount = 0;
      const handler = () => invocationCount++;
      const et = new EventTarget();
      et.addEventListener("test", handler, firstOptions);
      et.addEventListener("test", handler, secondOptions);
      et.dispatchEvent(new Event("test", { bubbles: true }));
      expect(invocationCount).toBe(expectedCount);
    },
  );
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/passive-by-default.html
describe("default passive value — https://dom.spec.whatwg.org/#default-passive-value", () => {
  const eventNames: Record<string, boolean> = {
    touchstart: true,
    touchmove: true,
    wheel: true,
    mousewheel: true,
    touchend: false,
  };

  function isListenerPassive(
    eventName: string,
    eventTarget: EventTarget,
    expectPassive: boolean,
    passiveLabel: string,
    ...options: [options?: { passive: boolean | undefined }]
  ) {
    let defaultPrevented: boolean | null = null;
    const handler = (event: Event) => {
      event.preventDefault();
      defaultPrevented = event.defaultPrevented;
      eventTarget.removeEventListener(eventName, handler);
    };
    eventTarget.addEventListener(eventName, handler, ...options);
    const ret = eventTarget.dispatchEvent(new Event(eventName, { cancelable: true }));
    const label = `${eventName} on ${eventTarget.constructor.name} with passive=${passiveLabel}`;
    expect(defaultPrevented, label).toBe(!expectPassive);
    expect(ret, label).toBe(expectPassive);
  }

  test("touchstart/touchmove/wheel/mousewheel are passive by default on window, document, html and body only", () => {
    const div = document.body!.appendChild(document.createElement("div"));
    for (const eventName in eventNames) {
      for (const eventTarget of [window, document, document.documentElement!, document.body!] as EventTarget[]) {
        isListenerPassive(eventName, eventTarget, eventNames[eventName], "omitted");
        isListenerPassive(eventName, eventTarget, eventNames[eventName], "undefined", { passive: undefined });
        isListenerPassive(eventName, eventTarget, false, "false", { passive: false });
        isListenerPassive(eventName, eventTarget, true, "true", { passive: true });
      }
      isListenerPassive(eventName, div, false, "omitted");
      isListenerPassive(eventName, div, false, "undefined", { passive: undefined });
      isListenerPassive(eventName, div, false, "false", { passive: false });
      isListenerPassive(eventName, div, true, "true", { passive: true });
    }
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/AddEventListenerOptions-signal.any.js
describe("signal option — https://dom.spec.whatwg.org/#dom-addeventlisteneroptions-signal", () => {
  test("aborting the signal removes the listener; an aborted signal never adds it", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener("test", handler, { signal: controller.signal });
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(1);
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(2);
    controller.abort();
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(2);
    et.addEventListener("test", handler, { signal: controller.signal });
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(2);
  });

  test("a signal does not prevent removeEventListener", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener("test", handler, { signal: controller.signal });
    et.removeEventListener("test", handler);
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(0);
  });

  test("works with once, capture and multiple listeners", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener("test", handler, { signal: controller.signal, once: true });
    et.addEventListener("first", handler, { signal: controller.signal, once: true });
    et.addEventListener("second", handler, { signal: controller.signal, once: true });
    et.addEventListener("cap", handler, { signal: controller.signal, capture: true });
    controller.abort();
    for (const type of ["test", "first", "second", "cap"]) et.dispatchEvent(new Event(type));
    expect(count).toBe(0);
  });

  test("removing a once listener works with a passed signal", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener("test", handler, { signal: controller.signal, once: true });
    et.removeEventListener("test", handler);
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(0);
  });

  test("aborting from a listener does not call future listeners", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener("test", () => controller.abort(), { signal: controller.signal });
    et.addEventListener("test", handler, { signal: controller.signal });
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(0);
  });

  test("adding then aborting a listener in another listener does not call it", () => {
    let count = 0;
    const handler = () => count++;
    const et = new EventTarget();
    const controller = new AbortController();
    et.addEventListener(
      "test",
      () => {
        et.addEventListener("test", handler, { signal: controller.signal });
        controller.abort();
      },
      { signal: controller.signal },
    );
    et.dispatchEvent(new Event("test"));
    expect(count).toBe(0);
  });

  test("aborting from a nested listener removes it", () => {
    const et = new EventTarget();
    const ac = new AbortController();
    let count = 0;
    et.addEventListener(
      "foo",
      () => {
        et.addEventListener(
          "foo",
          () => {
            count++;
            if (count > 5) ac.abort();
            et.dispatchEvent(new Event("foo"));
          },
          { signal: ac.signal },
        );
        et.dispatchEvent(new Event("foo"));
      },
      { once: true },
    );
    et.dispatchEvent(new Event("foo"));
    expect(count).toBe(6);
  });

  test("a stopped abort event still removes listeners before an abort handler can dispatch or re-register them", () => {
    const old = new AbortController();
    const next = new AbortController();
    const target = new EventTarget();
    const calls: string[] = [];
    const click = () => calls.push("click");
    old.signal.addEventListener("abort", (event) => {
      event.stopImmediatePropagation();
      target.dispatchEvent(new Event("click"));
      target.addEventListener("click", click, { signal: next.signal });
      target.dispatchEvent(new Event("click"));
    });
    target.addEventListener("click", click, { signal: old.signal });
    old.abort();
    target.dispatchEvent(new Event("click"));
    next.abort();
    target.dispatchEvent(new Event("click"));
    expect(calls).toEqual(["click", "click"]);
  });

  test("a synthetic abort event leaves a signal's existing listeners active", () => {
    const controller = new AbortController();
    const targets = [new EventTarget(), new EventTarget()];
    const calls: number[] = [];
    for (const [i, target] of targets.entries()) {
      target.addEventListener("click", () => calls.push(i), { signal: controller.signal });
    }
    controller.signal.dispatchEvent(new globalThis.Event("abort"));
    for (const target of targets) target.dispatchEvent(new Event("click"));
    controller.abort();
    for (const target of targets) target.dispatchEvent(new Event("click"));
    expect(calls).toEqual([0, 1]);
  });

  test("null as the signal throws TypeError (even with a null listener)", () => {
    const et = new EventTarget();
    expect(() => et.addEventListener("foo", () => {}, { signal: null as never })).toThrow(TypeError);
    expect(() => et.addEventListener("foo", null, { signal: null as never })).toThrow(TypeError);
  });
});

// https://github.com/web-platform-tests/wpt/blob/master/dom/events/EventListener-handleEvent.html
describe("callback interface — https://dom.spec.whatwg.org/#callbackdef-eventlistener", () => {
  test("calls the handleEvent method of an EventListener object with this = the object", () => {
    const type = "foo";
    const target = document.createElement("div");
    let that: unknown;
    let seen: Event | null = null;
    const eventListener = {
      handleEvent(evt: Event) {
        that = this;
        seen = evt;
      },
    };
    target.addEventListener(type, eventListener);
    target.dispatchEvent(new Event(type));
    expect(seen!.type).toBe(type);
    expect(seen!.target).toBe(target);
    expect(seen!.srcElement).toBe(target);
    expect(that).toBe(eventListener);
  });

  test("performs Get(handleEvent) every time the event is dispatched", () => {
    const target = document.createElement("div");
    let calls = 0;
    target.addEventListener("foo", {
      get handleEvent() {
        calls++;
        return () => {};
      },
    });
    expect(calls).toBe(0);
    target.dispatchEvent(new Event("foo"));
    target.dispatchEvent(new Event("foo"));
    expect(calls).toBe(2);
  });

  test("does not call handleEvent on a callable listener", () => {
    const target = document.createElement("div");
    let calls = 0;
    const eventListener = Object.assign(() => calls++, {
      handleEvent() {
        throw new Error("handleEvent should not be called on functions");
      },
    });
    target.addEventListener("foo", eventListener);
    target.dispatchEvent(new Event("foo"));
    expect(calls).toBe(1);
  });

  test("errors getting handleEvent, and non-callable handleEvent, are reported on the window", () => {
    const target = document.createElement("div");
    const errors: unknown[] = [];
    window.addEventListener("error", (e) => {
      errors.push((e as unknown as { error: unknown }).error);
      e.preventDefault();
    });
    const error = { name: "test" };
    target.addEventListener("foo", {
      get handleEvent(): never {
        throw error;
      },
    });
    target.addEventListener("bar", { handleEvent: null } as never);
    target.addEventListener("baz", { handleEvent: 42 } as never);
    target.dispatchEvent(new Event("foo"));
    target.dispatchEvent(new Event("bar"));
    target.dispatchEvent(new Event("baz"));
    expect(errors[0]).toBe(error);
    expect(errors[1]).toBeInstanceOf(TypeError);
    expect(errors[2]).toBeInstanceOf(TypeError);
  });

  test("a function listener is called with this = currentTarget", () => {
    const target = document.createElement("div");
    let self: unknown;
    target.addEventListener("foo", function (this: unknown) {
      self = this;
    });
    target.dispatchEvent(new Event("foo"));
    expect(self).toBe(target);
  });
});

describe("listener list mutation during dispatch — https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke", () => {
  test("step 2.2: a listener removed by an earlier listener (removed flag) is not invoked", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    const b = () => calls.push("b");
    et.addEventListener("x", () => {
      calls.push("a");
      et.removeEventListener("x", b);
    });
    et.addEventListener("x", b);
    et.dispatchEvent(new Event("x"));
    expect(calls).toEqual(["a"]);
  });

  test("step 1: listeners added to the current target during invocation are not invoked for this event", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    et.addEventListener("x", () => {
      calls.push("a");
      et.addEventListener("x", () => calls.push("late"));
    });
    et.dispatchEvent(new Event("x"));
    expect(calls).toEqual(["a"]);
    et.dispatchEvent(new Event("x"));
    expect(calls).toEqual(["a", "a", "late"]);
  });

  test("removing and re-adding the same callback during dispatch does not invoke it twice", () => {
    const et = new EventTarget();
    let count = 0;
    const fn = () => {
      count++;
      et.removeEventListener("x", fn);
      et.addEventListener("x", fn);
    };
    et.addEventListener("x", fn);
    et.dispatchEvent(new Event("x"));
    expect(count).toBe(1);
  });
});

describe("listener storage: compact for a few event types, indexed by type after that — https://dom.spec.whatwg.org/#concept-event-listener", () => {
  const TYPES = ["s-a", "s-b", "s-c", "s-d", "s-e", "s-f", "s-g"];
  const isCompact = (et: EventTarget) => {
    const slots = et[$listeners];
    return Array.isArray(slots) && slots.length <= 4;
  };

  test("a single event type uses its listener chain directly, and two to four use exact-size arrays", () => {
    const et = new EventTarget();
    et.addEventListener(TYPES[0], () => {});
    const head = et[$listeners];
    expect(Array.isArray(head)).toBe(false);
    et.addEventListener(TYPES[0], () => {});
    expect(et[$listeners]).toBe(head);
    for (const type of TYPES.slice(1, 4)) et.addEventListener(type, () => {});
    expect(isCompact(et)).toBe(true);
    expect(et[$listeners]).toHaveLength(4);
  });

  test("add-an-event-listener step 6 appends in order across the switch to the indexed layout, and every type still dispatches to its own listeners", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    for (const type of TYPES) {
      et.addEventListener(type, () => calls.push(`${type} 1`));
      et.addEventListener(type, () => calls.push(`${type} 2`));
    }
    expect(isCompact(et)).toBe(false);
    for (const type of TYPES) et.dispatchEvent(new Event(type));
    expect(calls).toEqual(TYPES.flatMap((type) => [`${type} 1`, `${type} 2`]));
  });

  test("platform events and arbitrary custom names remain distinct on the same target", () => {
    const et = new EventTarget();
    const names = ["click", "change", "0", "length", "__proto__", "constructor", "keydown"];
    const seen: string[] = [];
    const listener = (event: Event) => seen.push(event.type);
    for (const name of names) et.addEventListener(name, listener);
    for (const name of names) et.dispatchEvent(new Event(name));
    expect(seen).toEqual(names);
    for (const name of names) et.removeEventListener(name, listener);
    for (const name of names) et.dispatchEvent(new Event(name));
    expect(seen).toEqual(names);
  });

  test("remove-an-event-listener in the compact layout: the last listener of a type leaves, the type can be listened for again, and the others are untouched", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    const a = () => calls.push("a");
    const b = () => calls.push("b");
    et.addEventListener(TYPES[0], a);
    et.addEventListener(TYPES[1], b);
    et.removeEventListener(TYPES[0], a);
    et.dispatchEvent(new Event(TYPES[0]));
    et.dispatchEvent(new Event(TYPES[1]));
    expect(calls).toEqual(["b"]);
    et.addEventListener(TYPES[0], a);
    expect(et[$listeners]).toHaveLength(2);
    et.dispatchEvent(new Event(TYPES[0]));
    expect(calls).toEqual(["b", "a"]);
  });

  test("inner invoke: a listener that adds the target's fifth type mid-dispatch (replacing the storage) neither loses the listeners after it nor runs the new one for this event", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    for (const type of TYPES.slice(1, 4)) et.addEventListener(type, () => calls.push(type));
    et.addEventListener(TYPES[0], () => {
      calls.push("first");
      et.addEventListener(TYPES[4], () => calls.push("fifth type"));
      et.addEventListener(TYPES[0], () => calls.push("added during dispatch"));
    });
    et.addEventListener(TYPES[0], () => calls.push("second"));
    et.dispatchEvent(new Event(TYPES[0]));
    expect(calls).toEqual(["first", "second"]);
    expect(isCompact(et)).toBe(false);
    et.dispatchEvent(new Event(TYPES[4]));
    et.dispatchEvent(new Event(TYPES[0]));
    expect(calls).toEqual(["first", "second", "fifth type", "first", "second", "added during dispatch"]);
  });

  test("event handler IDL attributes and listeners share the storage on an element", () => {
    const input = document.createElement("input") as HTMLElement;
    const calls: string[] = [];
    input.addEventListener("invalid", () => calls.push("listener"));
    // The on* IDL attributes are installed on the prototypes at run time (events/handlers.ts).
    (input as unknown as { onclick: () => void }).onclick = () => calls.push("handler");
    document.body!.append(input);
    input.dispatchEvent(new Event("invalid"));
    input.click();
    expect(calls).toEqual(["listener", "handler"]);
    const slots = input[$listeners];
    expect(slots).toHaveLength(2);
    expect(Array.isArray(slots) && new Set(slots.map((head) => head?.id))).toEqual(
      new Set([typeIdOf("invalid"), typeIdOf("click")]),
    );
  });
});

// Long listener chains. listeners.ts indexes a chain that grows past 64 listeners and drops the
// index once it is down to 16: LONG is comfortably past the first, SHORT at the second. The tests
// assert behaviour; where dropping the index changes nothing observable, they read the layout
// (`indexedTypes`) as the "listener storage" block above does.
const LONG = 100;
const SHORT = 16;

const range = (start: number, end: number): number[] => Array.from({ length: end - start }, (_, i) => start + i);

/** `n` listeners; the i-th records `${prefix}${i}` in `calls`. */
function recorders(calls: string[], prefix: string, n: number): Array<(event: Event) => void> {
  return Array.from({ length: n }, (_, i) => () => void calls.push(`${prefix}${i}`));
}

/** `recorders` as `{ handleEvent }` objects. */
function recorderObjects(calls: string[], prefix: string, n: number): Array<{ handleEvent(event: Event): void }> {
  return recorders(calls, prefix, n).map((handleEvent) => ({ handleEvent }));
}

/** What `recorders(calls, prefix, …)` records for `indices`, in that order. */
function labels(prefix: string, indices: readonly number[]): string[] {
  return indices.map((i) => `${prefix}${i}`);
}

/** The type ids whose chains on `et` carry a ChainIndex (listeners.ts `slots.chains`). */
function indexedTypes(et: EventTarget): ListenerType[] {
  const slots = et[$listeners] as { chains?: Map<ListenerType, unknown> } | null | undefined;
  return [...(slots?.chains?.keys() ?? [])];
}

describe("addEventListener() on a chain past the index threshold — https://dom.spec.whatwg.org/#dom-eventtarget-addeventlistener", () => {
  test.each([
    { kind: "functions", make: recorders },
    { kind: "handleEvent objects", make: recorderObjects },
  ])(
    "add an event listener step 5 with $kind: adding every callback again is a no-op, including the ones appended after the index was built",
    ({ make }) => {
      const et = new EventTarget();
      const calls: string[] = [];
      const callbacks = make(calls, "", LONG);
      for (const callback of callbacks) et.addEventListener("ping", callback);
      for (const callback of callbacks) et.addEventListener("ping", callback);
      expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
      expect(listenerCount(et)).toBe(LONG);
      et.dispatchEvent(new Event("ping"));
      expect(calls).toEqual(labels("", range(0, LONG)));
    },
  );

  test("add an event listener step 5: one callback is a capture and a bubble listener in the same indexed chain, deduplicated and removed separately", () => {
    const parent = document.createElement("div");
    const child = parent.appendChild(document.createElement("span"));
    const calls: string[] = [];
    const callbacks = Array.from(
      { length: LONG },
      (_, i) => (event: Event) => void calls.push(`${i}@${event.eventPhase}`),
    );
    for (const callback of callbacks) parent.addEventListener("ping", callback);
    for (const callback of callbacks) parent.addEventListener("ping", callback, true);
    for (const callback of callbacks) parent.addEventListener("ping", callback, { capture: true });
    for (const callback of callbacks) parent.addEventListener("ping", callback, false);
    expect(listenerCount(parent)).toBe(2 * LONG);
    const even = range(0, LONG).filter((i) => i % 2 === 0);
    const odd = range(0, LONG).filter((i) => i % 2 === 1);
    for (const i of even) parent.removeEventListener("ping", callbacks[i], true);
    for (const i of odd) parent.removeEventListener("ping", callbacks[i]);
    expect(listenerCount(parent)).toBe(LONG);
    child.dispatchEvent(new Event("ping", { bubbles: true }));
    expect(calls).toEqual([...odd.map((i) => `${i}@1`), ...even.map((i) => `${i}@3`)]);
  });

  test("capture listeners behind a bubble listener survive indexing and removal of a once listener", () => {
    const parent = document.createElement("div");
    const child = parent.appendChild(document.createElement("span"));
    const calls: string[] = [];
    parent.addEventListener("ping", () => calls.push("bubble"));
    parent.addEventListener("ping", () => calls.push("once"), { capture: true, once: true });
    parent.addEventListener("ping", () => calls.push("capture"), true);
    for (const callback of recorders(calls, "bubble", LONG)) parent.addEventListener("ping", callback);
    expect(indexedTypes(parent)).toEqual([typeIdOf("ping")]);
    child.dispatchEvent(new Event("ping"));
    child.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(["once", "capture", "capture"]);
  });

  test.each([1, 3, LONG])("a chain of %i bubble listeners gains and loses capture listeners during dispatch", (n) => {
    const root = document.createElement("div");
    const parent = root.appendChild(document.createElement("div"));
    const child = parent.appendChild(document.createElement("span"));
    const calls: string[] = [];
    for (const callback of recorders(calls, "bubble", n)) parent.addEventListener("ping", callback);
    const bubbles = labels("bubble", range(0, n));
    const capture = () => {
      parent.addEventListener("ping", () => calls.push("capture"), { capture: true, once: true });
    };
    // The ancestor adds a listener before parent capture, the target adds one after it.
    root.addEventListener("ping", capture, { capture: true, once: true });
    child.addEventListener(
      "ping",
      () => {
        calls.push("target");
        capture();
      },
      { once: true },
    );
    const event = new Event("ping", { bubbles: true });
    child.dispatchEvent(event);
    expect(calls.splice(0)).toEqual(["capture", "target", ...bubbles]);
    child.dispatchEvent(event);
    expect(calls.splice(0)).toEqual(["capture", ...bubbles]);
    child.dispatchEvent(event);
    expect(calls).toEqual(bubbles);
  });

  // Adding a second type replaces a one-type target's slot array, and the fifth switches it to the
  // indexed layout: the chain's index moves to the new array, and is dropped from it.
  test.each([
    { name: "a second type, removed before the chain shrinks", extra: ["a"], order: ["others", "shrink"], bare: true },
    { name: "a second type, removed after the chain shrinks", extra: ["a"], order: ["shrink", "others"], bare: true },
    {
      name: "a fifth type, removed before the chain shrinks",
      extra: ["a", "b", "c", "d"],
      order: ["others", "shrink"],
      bare: false,
    },
    {
      name: "a fifth type, removed after the chain shrinks",
      extra: ["a", "b", "c", "d"],
      order: ["shrink", "others"],
      bare: false,
    },
  ] as const)(
    "the index of a long chain survives adding $name, keeps listenerCount right at each step, and is still dropped at the end",
    ({ extra, order, bare }) => {
      const et = new EventTarget();
      const calls: string[] = [];
      const pings = recorders(calls, "p", LONG);
      for (const fn of pings) et.addEventListener("ping", fn);
      expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
      const others = extra.map((type) => [type, () => void calls.push(type)] as const);
      for (const [type, fn] of others) et.addEventListener(type, fn);
      expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
      expect(listenerCount(et)).toBe(LONG + extra.length);
      // The index on the new array still finds the tail and the callbacks.
      et.removeEventListener("ping", pings[LONG - 1]);
      expect(listenerCount(et)).toBe(LONG - 1 + extra.length);
      et.addEventListener("ping", pings[LONG - 1]);
      et.addEventListener("ping", pings[0]);
      expect(listenerCount(et)).toBe(LONG + extra.length);
      const steps = {
        others: { run: () => others.forEach(([type, fn]) => et.removeEventListener(type, fn)), removes: extra.length },
        shrink: {
          run: () => pings.slice(0, LONG - SHORT).forEach((fn) => et.removeEventListener("ping", fn)),
          removes: LONG - SHORT,
        },
      };
      let count = LONG + extra.length;
      for (const step of order) {
        steps[step].run();
        count -= steps[step].removes;
        expect(listenerCount(et)).toBe(count);
      }
      expect(indexedTypes(et)).toEqual([]);
      expect(Array.isArray(et[$listeners])).toBe(!bare);
      et.dispatchEvent(new Event("ping"));
      for (const type of extra) et.dispatchEvent(new Event(type));
      expect(calls).toEqual(labels("p", range(LONG - SHORT, LONG)));
    },
  );
});

describe("removeEventListener() on an indexed chain — https://dom.spec.whatwg.org/#dom-eventtarget-removeeventlistener", () => {
  test.each([
    { name: "the head", removed: [0] },
    { name: "the head, then the new head", removed: [0, 1] },
    { name: "a middle listener", removed: [50] },
    { name: "a middle listener, then the one after it", removed: [50, 51] },
    { name: "a middle listener, then the one before it", removed: [51, 50] },
    { name: "the tail", removed: [LONG - 1] },
    { name: "the listener before the tail, then the tail", removed: [LONG - 2, LONG - 1] },
  ])(
    "removing $name keeps the rest in order, appends after the new tail, and lets the removed callbacks be added again",
    ({ removed }) => {
      const et = new EventTarget();
      const calls: string[] = [];
      const fns = recorders(calls, "", LONG);
      for (const fn of fns) et.addEventListener("ping", fn);
      for (const i of removed) et.removeEventListener("ping", fns[i]);
      et.addEventListener("ping", () => void calls.push("late"));
      const kept = range(0, LONG).filter((i) => !removed.includes(i));
      expect(listenerCount(et)).toBe(kept.length + 1);
      et.dispatchEvent(new Event("ping"));
      expect(calls).toEqual([...labels("", kept), "late"]);
      for (const i of removed) et.addEventListener("ping", fns[i]);
      expect(listenerCount(et)).toBe(LONG + 1);
      calls.length = 0;
      et.dispatchEvent(new Event("ping"));
      expect(calls).toEqual([...labels("", kept), "late", ...labels("", removed)]);
    },
  );

  test("removal down to 16 listeners drops the index and the target holds the bare chain again; growing past the threshold indexes it again; removing the rest empties the target", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    const fns = recorders(calls, "", LONG);
    for (const fn of fns) et.addEventListener("ping", fn);
    expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
    for (const fn of fns.slice(0, LONG - SHORT)) et.removeEventListener("ping", fn);
    expect(listenerCount(et)).toBe(SHORT);
    expect(indexedTypes(et)).toEqual([]);
    expect(Array.isArray(et[$listeners])).toBe(false);
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(labels("", range(LONG - SHORT, LONG)));

    for (const fn of fns) et.addEventListener("ping", fn);
    expect(listenerCount(et)).toBe(LONG);
    expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([...labels("", range(LONG - SHORT, LONG)), ...labels("", range(0, LONG - SHORT))]);

    for (const fn of fns) et.removeEventListener("ping", fn);
    expect(listenerCount(et)).toBe(0);
    expect(et[$listeners] ?? null).toBeNull();
    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([]);
  });

  test("an event handler's listener inside an indexed chain keeps its place when the handler is replaced, leaves the chain when it is set to null, and is appended when set again", () => {
    const el = document.createElement("div") as unknown as HTMLElement & { onclick: (() => void) | null };
    const calls: string[] = [];
    const before = recorders(calls, "b", LONG / 2);
    const after = recorders(calls, "a", LONG / 2);
    for (const fn of before) el.addEventListener("click", fn);
    el.onclick = () => void calls.push("handler 1");
    for (const fn of after) el.addEventListener("click", fn);
    expect(indexedTypes(el)).toEqual([typeIdOf("click")]);
    const bs = labels("b", range(0, LONG / 2));
    const as = labels("a", range(0, LONG / 2));
    el.dispatchEvent(new Event("click"));
    expect(calls).toEqual([...bs, "handler 1", ...as]);

    el.onclick = () => void calls.push("handler 2");
    calls.length = 0;
    el.dispatchEvent(new Event("click"));
    expect(calls).toEqual([...bs, "handler 2", ...as]);

    el.onclick = null;
    expect(listenerCount(el)).toBe(LONG);
    calls.length = 0;
    el.dispatchEvent(new Event("click"));
    expect(calls).toEqual([...bs, ...as]);

    el.onclick = () => void calls.push("handler 3");
    calls.length = 0;
    el.dispatchEvent(new Event("click"));
    expect(calls).toEqual([...bs, ...as, "handler 3"]);
  });
});

describe("inner invoke while a dispatch indexes a chain or drops its index — https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke", () => {
  // Listener "actor" sits after the first `actor` of `initial` listeners. When it runs it adds `add`
  // new listeners, then removes the originals in `remove` and the new ones in `removeAdded`.
  // Step 1 clones the list: the new listeners do not run in this dispatch, and step 2.1 skips the
  // removed originals the dispatch has not reached yet.
  test.each([
    {
      name: "the first listener adds enough to index the chain, then removes listeners after it",
      initial: 10,
      actor: 0,
      add: LONG,
      remove: [3, 7],
      removeAdded: [0, 50, LONG - 1],
      indexed: [typeIdOf("ping")],
    },
    {
      name: "a middle listener adds enough to index the chain, then removes listeners on both sides of it",
      initial: 10,
      actor: 5,
      add: LONG,
      remove: [2, 8],
      removeAdded: [LONG - 1],
      indexed: [typeIdOf("ping")],
    },
    {
      name: "the last listener adds enough to index the chain, then removes the first and the one before it",
      initial: 10,
      actor: 10,
      add: LONG,
      remove: [0, 9],
      removeAdded: [0],
      indexed: [typeIdOf("ping")],
    },
    {
      name: "the first listener of an indexed chain removes all but 10 listeners after it",
      initial: LONG,
      actor: 0,
      add: 3,
      remove: range(0, LONG - 10),
      removeAdded: [1],
      indexed: [],
    },
    {
      name: "a middle listener of an indexed chain removes listeners on both sides down to 10",
      initial: LONG,
      actor: LONG / 2,
      add: 3,
      remove: range(10, LONG),
      removeAdded: [1],
      indexed: [],
    },
    {
      name: "the last listener of an indexed chain removes all but 10 listeners before it",
      initial: LONG,
      actor: LONG,
      add: 3,
      remove: range(5, LONG - 5),
      removeAdded: [2],
      indexed: [],
    },
  ])("$name: this dispatch runs exactly the listeners of its clone, the next one the new list", (c) => {
    const et = new EventTarget();
    const calls: string[] = [];
    const originals = recorders(calls, "o", c.initial);
    const added = recorders(calls, "n", c.add);
    const actor = () => {
      calls.push("actor");
      for (const fn of added) et.addEventListener("ping", fn);
      for (const i of c.remove) et.removeEventListener("ping", originals[i]);
      for (const j of c.removeAdded) et.removeEventListener("ping", added[j]);
    };
    for (const fn of originals.slice(0, c.actor)) et.addEventListener("ping", fn);
    et.addEventListener("ping", actor);
    for (const fn of originals.slice(c.actor)) et.addEventListener("ping", fn);
    const kept = (indices: number[], removed: number[]) => indices.filter((i) => !removed.includes(i));

    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([
      ...labels("o", range(0, c.actor)),
      "actor",
      ...labels("o", kept(range(c.actor, c.initial), c.remove)),
    ]);
    expect(indexedTypes(et)).toEqual(c.indexed);
    expect(listenerCount(et)).toBe(c.initial - c.remove.length + 1 + c.add - c.removeAdded.length);

    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([
      ...labels("o", kept(range(0, c.actor), c.remove)),
      "actor",
      ...labels("o", kept(range(c.actor, c.initial), c.remove)),
      ...labels("n", kept(range(0, c.add), c.removeAdded)),
    ]);
  });

  test("step 2.5: once listeners leave an indexed chain as they run, the next dispatch skips them, and their callbacks can be added again", () => {
    const et = new EventTarget();
    const calls: string[] = [];
    const fns = recorders(calls, "", LONG);
    const once = range(0, LONG).filter((i) => i % 3 === 0);
    const kept = range(0, LONG).filter((i) => i % 3 !== 0);
    for (const [i, fn] of fns.entries()) et.addEventListener("ping", fn, { once: i % 3 === 0 });
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(labels("", range(0, LONG)));
    expect(listenerCount(et)).toBe(kept.length);
    expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);

    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(labels("", kept));

    for (const i of once) et.addEventListener("ping", fns[i]);
    expect(listenerCount(et)).toBe(LONG);
    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([...labels("", kept), ...labels("", once)]);
  });
});

describe("add an event listener step 6: abort steps remove the listener from an indexed chain — https://dom.spec.whatwg.org/#add-an-event-listener, https://dom.spec.whatwg.org/#abortsignal-abort-algorithms", () => {
  test("aborting removes the listeners the signal registered and keeps the rest in order; their callbacks can be added again", () => {
    const et = new EventTarget();
    const controller = new AbortController();
    const calls: string[] = [];
    const fns = recorders(calls, "", LONG);
    const even = range(0, LONG).filter((i) => i % 2 === 0);
    const odd = range(0, LONG).filter((i) => i % 2 === 1);
    for (const i of even) {
      et.addEventListener("ping", fns[i]);
      et.addEventListener("ping", fns[i + 1], { signal: controller.signal });
    }
    controller.abort();
    expect(listenerCount(et)).toBe(even.length);
    expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(labels("", even));

    for (const i of odd) et.addEventListener("ping", fns[i]);
    expect(listenerCount(et)).toBe(LONG);
    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([...labels("", even), ...labels("", odd)]);
  });

  test("an abort handler that runs before the abort steps re-adds a callback with a new signal: it moves to the end, survives the old signal, and leaves with the new one", () => {
    const et = new EventTarget();
    const first = new AbortController();
    const second = new AbortController();
    const calls: string[] = [];
    const kept = recorders(calls, "k", LONG);
    const aborted = recorders(calls, "", LONG);
    // Registered before any listener uses the signal, so it runs before the abort steps.
    first.signal.addEventListener("abort", () => et.addEventListener("ping", aborted[10], { signal: second.signal }));
    for (const fn of kept) et.addEventListener("ping", fn);
    for (const fn of aborted) et.addEventListener("ping", fn, { signal: first.signal });

    first.abort();
    expect(listenerCount(et)).toBe(LONG + 1);
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual([...labels("k", range(0, LONG)), "10"]);

    second.abort();
    expect(listenerCount(et)).toBe(LONG);
    expect(indexedTypes(et)).toEqual([typeIdOf("ping")]);
    calls.length = 0;
    et.dispatchEvent(new Event("ping"));
    expect(calls).toEqual(labels("k", range(0, LONG)));
  });
});

// Ours. listeners.ts keeps one weak reference per (signal, target) pair and groups a target's
// listeners by signal; these cross the paths where a group empties, is created again, or shares a
// target or a signal with others.
describe("add an event listener step 6: one signal over several listeners and targets — https://dom.spec.whatwg.org/#add-an-event-listener, https://dom.spec.whatwg.org/#abortsignal-abort-algorithms", () => {
  const fire = (target: EventTarget, type: string) => target.dispatchEvent(new Event(type));

  test("aborting removes the signal's listeners from the element, its document and the window", () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const el = document.createElement("div");
    const options = { signal: controller.signal };
    el.addEventListener("a", () => calls.push("el a"), options);
    el.addEventListener("b", () => calls.push("el b"), options);
    document.addEventListener("a", () => calls.push("document a"), options);
    window.addEventListener("a", () => calls.push("window a"), options);
    el.addEventListener("a", () => calls.push("el a, no signal"));
    controller.abort();
    fire(el, "a");
    fire(el, "b");
    fire(document, "a");
    fire(window, "a");
    expect(calls).toEqual(["el a, no signal"]);
  });

  test("aborting one of two signals on a target leaves the other signal's listeners", () => {
    const first = new AbortController();
    const second = new AbortController();
    const calls: string[] = [];
    const el = document.createElement("div");
    el.addEventListener("a", () => calls.push("first"), { signal: first.signal });
    el.addEventListener("a", () => calls.push("second"), { signal: second.signal });
    first.abort();
    fire(el, "a");
    second.abort();
    fire(el, "a");
    expect(calls).toEqual(["second"]);
  });

  test("a listener added again after the signal's only listener on that target was removed by hand is still aborted", () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const el = document.createElement("div");
    const other = document.createElement("div");
    const removed = () => calls.push("removed");
    // `other` keeps the signal's bookkeeping alive while el's group empties.
    other.addEventListener("a", () => calls.push("other"), { signal: controller.signal });
    el.addEventListener("a", removed, { signal: controller.signal });
    el.removeEventListener("a", removed);
    el.addEventListener("a", () => calls.push("again"), { signal: controller.signal });
    fire(el, "a");
    controller.abort();
    fire(el, "a");
    fire(other, "a");
    expect(calls).toEqual(["again"]);
  });

  test("a signal whose listeners were all removed by hand works for listeners added later", () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const el = document.createElement("div");
    const removed = () => calls.push("removed");
    el.addEventListener("a", removed, { signal: controller.signal });
    el.removeEventListener("a", removed);
    el.addEventListener("a", () => calls.push("later"), { signal: controller.signal });
    fire(el, "a");
    controller.abort();
    fire(el, "a");
    expect(calls).toEqual(["later"]);
  });

  test("100 add and remove cycles on 40 targets with one long-lived signal, then abort: nothing is left", () => {
    const controller = new AbortController();
    const calls: number[] = [];
    const targets = Array.from({ length: 40 }, () => document.createElement("div"));
    const handlers = targets.map((_, i) => () => calls.push(i));
    for (let cycle = 0; cycle < 100; cycle++) {
      targets.forEach((target, i) => target.addEventListener("a", handlers[i], { signal: controller.signal }));
      targets.forEach((target, i) => target.removeEventListener("a", handlers[i]));
    }
    targets.forEach((target, i) => target.addEventListener("a", handlers[i], { signal: controller.signal }));
    targets.forEach((target) => fire(target, "a"));
    controller.abort();
    targets.forEach((target) => fire(target, "a"));
    expect(calls).toEqual(targets.map((_, i) => i));
    expect(targets.map((target) => listenerCount(target))).toEqual(targets.map(() => 0));
  });

  test("a once listener that already ran is not touched again when its signal aborts", () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const el = document.createElement("div");
    el.addEventListener("a", () => calls.push("once"), { signal: controller.signal, once: true });
    el.addEventListener("a", () => calls.push("kept"), { signal: controller.signal });
    fire(el, "a");
    fire(el, "a");
    controller.abort();
    fire(el, "a");
    expect(calls).toEqual(["once", "kept", "kept"]);
  });
});
