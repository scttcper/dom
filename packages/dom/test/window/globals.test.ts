/**
 * Installing a Window as the host global, and restoring the host afterwards.
 *
 * Spec: HTML Standard §7.2 "The Window object"
 *   https://html.spec.whatwg.org/#the-window-object
 *   (https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-window-object)
 *   https://html.spec.whatwg.org/#dom-window (window/self/frames), #dom-parent, #dom-top
 *   https://webidl.spec.whatwg.org/#es-interfaces (interface objects on the global)
 *   https://html.spec.whatwg.org/#dom-document-defaultview
 *   https://webidl.spec.whatwg.org/#Replaceable (read-only attributes assigned through the global)
 *
 * Contract (src/window/globals.ts): the host global becomes the window; DOM interface objects
 * replace Node's DOM-ish globals while installed; Node's timers/URL/fetch/DOMException stay;
 * uninstall() restores every replaced descriptor without invoking Node's lazy getters. The
 * window's compat profile (src/window/compat.ts) decides which APIs beyond jsdom's are installed;
 * tests/compat/test/surface/ checks each profile against the real jsdom.
 */
import { execFileSync } from "node:child_process";
import { constants as vmConstants, createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createWindow,
  currentWindowOrNull,
  installGlobals,
  Event as CtrlDomEvent,
  EventTarget as CtrlDomEventTarget,
  Node as CtrlDomNode,
  FormData as CtrlDomFormData,
  type Window,
} from "@ctrl/dom";

type G = Record<string, unknown>;

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.useRealTimers();
});

function installOn(
  target: G = {},
  window: Window = createWindow(),
): { target: G; window: Window; uninstall: () => void } {
  const uninstall = installGlobals(window, target);
  cleanup = () => {
    uninstall();
    window.close();
  };
  return { target, window, uninstall };
}

describe("WindowProxy self references — https://html.spec.whatwg.org/#dom-window", () => {
  test("window, self, frames, parent and top are the host global", () => {
    const { target } = installOn();
    for (const key of ["window", "self", "frames", "parent", "top"]) expect(target[key]).toBe(target);
  });

  test("document is the window's document and defaultView is the host global", () => {
    const { target, window } = installOn();
    expect(target.document).toBe(window.document);
    expect(window.document.defaultView).toBe(target);
  });
});

describe("events at the window expose the WindowProxy — https://dom.spec.whatwg.org/#concept-event-dispatch", () => {
  type Listen = (type: string, fn: (this: unknown, e: Event) => void, capture?: boolean) => void;

  test("an event dispatched at the window has the host global as target, currentTarget, this and composedPath()", () => {
    const { target } = installOn();
    const seen: unknown[][] = [];
    (target.addEventListener as Listen)("focus", function (this: unknown, e: Event) {
      seen.push([e.target, e.currentTarget, this, e.composedPath()]);
    });
    (target.dispatchEvent as (e: Event) => boolean)(new (target.Event as typeof Event)("focus"));
    expect(seen).toEqual([[target, target, target, [target]]]);
  });

  test("an event bubbling from the document reaches the window with currentTarget/this as the host global", () => {
    const { target, window } = installOn();
    const seen: unknown[][] = [];
    (target.addEventListener as Listen)("click", function (this: unknown, e: Event) {
      seen.push([e.target, e.currentTarget, this, e.composedPath().at(-1), e.eventPhase]);
    });
    window.document.body!.dispatchEvent(new CtrlDomEvent("click", { bubbles: true }));
    expect(seen).toEqual([[window.document.body, target, target, target, CtrlDomEvent.BUBBLING_PHASE]]);
  });

  test("once listeners and on* handlers still work on the window", () => {
    const { target } = installOn();
    const calls: unknown[] = [];
    (target.addEventListener as (type: string, fn: () => void, o: object) => void)("resize", () => calls.push("once"), {
      once: true,
    });
    target.onresize = function (this: unknown) {
      calls.push(this === target ? "handler" : "handler (wrong this)");
    };
    const fire = () => (target.dispatchEvent as (e: Event) => boolean)(new (target.Event as typeof Event)("resize"));
    fire();
    fire();
    expect(calls).toEqual(["once", "handler", "handler"]);
  });

  test("without installGlobals the Window itself is the target", () => {
    const window = createWindow();
    let got: unknown = null;
    window.addEventListener("focus", (e) => (got = e.target));
    window.dispatchEvent(new CtrlDomEvent("focus"));
    expect(got).toBe(window);
    window.close();
  });
});

describe("interface objects — https://webidl.spec.whatwg.org/#es-interfaces", () => {
  test("DOM interfaces are installed as non-enumerable data properties", () => {
    const { target } = installOn();
    expect(target.Node).toBe(CtrlDomNode);
    expect(target.EventTarget).toBe(CtrlDomEventTarget);
    for (const name of [
      "Element",
      "HTMLElement",
      "Document",
      "Text",
      "Event",
      "CustomEvent",
      "Storage",
      "Location",
      "History",
      "DOMRect",
      "IntersectionObserver",
      "FileReader",
      "FileList",
      "DOMParser",
      "XMLSerializer",
      "MessageEvent",
    ]) {
      expect(typeof target[name], name).toBe("function");
    }
    const d = Object.getOwnPropertyDescriptor(target, "Node")!;
    expect(d.enumerable).toBe(false);
    expect(d.writable).toBe(true);
  });

  test("namespace and legacy callback interface objects are exposed (https://webidl.spec.whatwg.org/#legacy-callback-interface-object)", () => {
    const { target } = installOn();
    const NodeFilter = target.NodeFilter as Record<string, number>;
    expect(NodeFilter.SHOW_TEXT).toBe(4);
    expect(NodeFilter.FILTER_ACCEPT).toBe(1);
    expect(typeof (target.CSS as { escape: unknown }).escape).toBe("function");
    expect((createWindow() as unknown as G).NodeFilter).toBe(NodeFilter);
  });

  test("interface objects are shared module-level classes on every window", () => {
    const a = createWindow() as unknown as G;
    const b = createWindow() as unknown as G;
    expect(a.HTMLElement).toBe(b.HTMLElement);
    expect(a.Node).toBe(CtrlDomNode);
  });
});

describe("installing on globalThis", () => {
  test("replaces Node's DOM-ish globals and restores them, keeping Node's platform APIs", () => {
    const g = globalThis as unknown as G;
    const before = {
      Event: Object.getOwnPropertyDescriptor(g, "Event"),
      EventTarget: Object.getOwnPropertyDescriptor(g, "EventTarget"),
      navigator: Object.getOwnPropertyDescriptor(g, "navigator"),
      localStorage: Object.getOwnPropertyDescriptor(g, "localStorage"),
      DOMException: g.DOMException,
      setTimeout: g.setTimeout,
      URL: g.URL,
      fetch: g.fetch,
      Blob: g.Blob,
      FormData: g.FormData,
    };
    expect(g.window).toBeUndefined();
    const window = createWindow();
    const uninstall = installGlobals(window, g);
    try {
      expect(g.window).toBe(g);
      expect(g.document).toBe(window.document);
      expect(g.EventTarget).toBe(CtrlDomEventTarget);
      expect(g.navigator).toBe(window.navigator);
      expect(g.localStorage).toBe(window.localStorage);
      expect(g.FormData).toBe(CtrlDomFormData);
      expect(g.FormData).not.toBe(before.FormData);
      expect(g.DOMException).toBe(before.DOMException);
      expect(g.setTimeout).toBe(before.setTimeout);
      expect(g.URL).toBe(before.URL);
      expect(g.fetch).toBe(before.fetch);
      expect(g.Blob).toBe(before.Blob);
      expect(currentWindowOrNull()).toBe(window);
    } finally {
      uninstall();
      window.close();
    }
    expect(g.window).toBeUndefined();
    expect(g.document).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(g, "Event")).toEqual(before.Event);
    expect(Object.getOwnPropertyDescriptor(g, "EventTarget")).toEqual(before.EventTarget);
    expect(Object.getOwnPropertyDescriptor(g, "navigator")).toEqual(before.navigator);
    expect(Object.getOwnPropertyDescriptor(g, "localStorage")).toEqual(before.localStorage);
    expect(g.FormData).toBe(before.FormData);
  });

  test("uninstall is idempotent and restores the previously current window", () => {
    const first = createWindow();
    const second = createWindow();
    expect(currentWindowOrNull()).toBe(second);
    const { uninstall } = installOn({}, first);
    expect(currentWindowOrNull()).toBe(first);
    uninstall();
    uninstall();
    expect(currentWindowOrNull()).toBe(second);
  });
});

describe("methods — https://html.spec.whatwg.org/#the-window-object", () => {
  test("methods are bound to the window", () => {
    const { target, window } = installOn({}, createWindow({ compat: "modern" }));
    const spy = vi.fn();
    (target.addEventListener as (t: string, l: () => void) => void)("custom", spy);
    window.dispatchEvent(new (target.Event as new (t: string) => never)("custom"));
    expect(spy).toHaveBeenCalledTimes(1);
    const mql = (target.matchMedia as (q: string) => { matches: boolean })("(min-width: 1px)");
    expect(mql.matches).toBe(true);
  });

  test("requestAnimationFrame is a plain data property; on the global of its own realm, faking setTimeout drives it (as jsdom's frames in Vitest)", () => {
    const g = globalThis as unknown as G;
    const window = createWindow();
    const uninstall = installGlobals(window, g);
    try {
      const installed = g.requestAnimationFrame;
      const d = Object.getOwnPropertyDescriptor(g, "requestAnimationFrame")!;
      expect(d.writable).toBe(true);
      expect(d.configurable).toBe(true);
      // What @sinonjs/fake-timers does: assign a replacement, later assign the original back.
      const fake = () => 0;
      g.requestAnimationFrame = fake;
      expect(g.requestAnimationFrame).toBe(fake);
      g.requestAnimationFrame = installed;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const spy = vi.fn();
      (g.requestAnimationFrame as (cb: () => void) => number)(spy);
      vi.advanceTimersByTime(15);
      expect(spy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      uninstall();
      window.close();
    }
  });
});

describe("attributes — https://drafts.csswg.org/cssom-view/#extensions-to-the-window-interface", () => {
  test("innerWidth assignments reach the window (and matchMedia)", () => {
    const { target, window } = installOn({}, createWindow({ compat: "modern" }));
    target.innerWidth = 500;
    expect(window.innerWidth).toBe(500);
    expect((target.matchMedia as (q: string) => { matches: boolean })("(max-width: 600px)").matches).toBe(true);
  });

  test("read-only attributes are replaceable on the global", () => {
    const { target, window } = installOn();
    target.outerWidth = 1;
    expect(target.outerWidth).toBe(1);
    expect(window.outerWidth).toBe(1024);
  });

  test("location assignment navigates", () => {
    const { target, window } = installOn();
    target.location = "/next";
    expect(window.location.pathname).toBe("/next");
  });

  test("event handler attributes forward", () => {
    const { target, window } = installOn();
    const handler = vi.fn();
    target.onresize = handler;
    expect((window as unknown as G).onresize).toBe(handler);
    window.resizeTo(10, 10);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("window.event is undefined outside dispatch", () => {
    const { target } = installOn();
    expect("event" in target).toBe(true);
    expect(target.event).toBeUndefined();
  });
});

type Target = Record<PropertyKey, unknown>;

// The kinds of object environments install on: Vitest's node-environment global (a plain object
// here), the inner global of a contextified vm context (its accessors run with the sandbox object
// as `this`), and the global of a DONT_CONTEXTIFY context (@ctrl/dom-jest-environment, Vitest VM pools).
const TARGET_KINDS: Array<[string, () => Target]> = [
  ["plain objects", () => ({})],
  ["the inner globalThis of contextified vm contexts", () => runInContext("globalThis", createContext({})) as Target],
  ["DONT_CONTEXTIFY vm contexts", () => createContext(vmConstants.DONT_CONTEXTIFY) as unknown as Target],
];

/** Window A on one target, then window B on another, both installed at once. */
function installTwo(
  makeTarget: () => Target,
  onTestFinished: (fn: () => void) => void,
): { a: Window; b: Window; targetA: Target; targetB: Target; uninstallA: () => void; uninstallB: () => void } {
  const a = createWindow();
  const b = createWindow();
  Object.assign(a, { innerWidth: 320, name: "a" });
  Object.assign(b, { innerWidth: 1440, name: "b" });
  const targetA = makeTarget();
  const targetB = makeTarget();
  const uninstallA = installGlobals(a, targetA);
  const uninstallB = installGlobals(b, targetB);
  onTestFinished(() => {
    uninstallB();
    uninstallA();
    a.close();
    b.close();
  });
  return { a, b, targetA, targetB, uninstallA, uninstallB };
}

/** The global itself, an object inheriting from it, and a Proxy of it. */
const receivers = (global: Target): Target[] => [global, Object.create(global) as Target, new Proxy(global, {})];

describe("window attributes on the global belong to their installation's window — https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-window-object", () => {
  test.for(TARGET_KINDS)(
    "with two windows installed on two %s, reads through each global, an object inheriting from it and a Proxy of it see that global's window",
    ([, makeTarget], { onTestFinished }) => {
      const { targetA, targetB } = installTwo(makeTarget, onTestFinished);
      expect(receivers(targetA).map((r) => [r.innerWidth, r.name])).toEqual([
        [320, "a"],
        [320, "a"],
        [320, "a"],
      ]);
      expect(receivers(targetB).map((r) => [r.innerWidth, r.name])).toEqual([
        [1440, "b"],
        [1440, "b"],
        [1440, "b"],
      ]);
    },
  );

  // A contextified global's interceptors do not run an inherited accessor's setter for an object
  // inheriting from it (the assignment is dropped) or for a Proxy of it (TypeError), with or
  // without @ctrl/dom: Node's vm, so only the global itself is assigned through there.
  test.for<[string, () => Target, (global: Target) => Target[], Array<[number, number]>]>([
    [
      "plain objects",
      TARGET_KINDS[0][1],
      receivers,
      [
        [500, 1440],
        [501, 1440],
        [502, 1440],
      ],
    ],
    ["the inner globalThis of contextified vm contexts", TARGET_KINDS[1][1], (global) => [global], [[500, 1440]]],
    [
      "DONT_CONTEXTIFY vm contexts",
      TARGET_KINDS[2][1],
      receivers,
      [
        [500, 1440],
        [501, 1440],
        [502, 1440],
      ],
    ],
  ])(
    "with two windows installed on two %s, assignments through each global (and, where the host runs the setter, an object inheriting from it and a Proxy of it) reach that global's window",
    ([, makeTarget, assignThrough, expected], { onTestFinished }) => {
      const { a, b, targetA } = installTwo(makeTarget, onTestFinished);
      const seen = assignThrough(targetA).map((r, i) => {
        r.innerWidth = 500 + i;
        return [a.innerWidth, b.innerWidth];
      });
      expect(seen).toEqual(expected);
    },
  );

  test.for(TARGET_KINDS)(
    "on %s, a getter captured from an installation still reads its own window after both are uninstalled",
    ([, makeTarget], { onTestFinished }) => {
      const { targetA, uninstallA, uninstallB } = installTwo(makeTarget, onTestFinished);
      const get = Object.getOwnPropertyDescriptor(targetA, "innerWidth")!.get!;
      uninstallB();
      uninstallA();
      expect([get.call(targetA), get.call(undefined)]).toEqual([320, 320]);
    },
  );

  test("two installations get distinct accessor functions: an expando on one's onresize getter is not on the other's", ({
    onTestFinished,
  }) => {
    const { targetA, targetB } = installTwo(() => ({}), onTestFinished);
    const getA = Object.getOwnPropertyDescriptor(targetA, "onresize")!.get! as { saved?: unknown };
    const getB = Object.getOwnPropertyDescriptor(targetB, "onresize")!.get! as { saved?: unknown };
    getA.saved = targetA;
    expect(getB).not.toBe(getA);
    expect(getB.saved).toBeUndefined();
  });

  // Whether an assignment reaches the window or replaces the global's property ([Replaceable],
  // https://webidl.spec.whatwg.org/#Replaceable) follows the window being installed, own properties included.
  test.each<[string, string, PropertyDescriptor, unknown, [unknown, unknown]]>([
    [
      "an own writable screen on the window receives the assignment",
      "screen",
      { value: "own", writable: true, enumerable: true, configurable: true },
      42,
      [42, 42],
    ],
    [
      "an own getter-only innerWidth on the window makes the assignment replace the global's property",
      "innerWidth",
      { get: () => 1, enumerable: true, configurable: true },
      5,
      [1, 5],
    ],
  ])("%s ([window value, global value] after assigning through the global)", (_label, key, own, value, expected) => {
    const window = createWindow();
    Object.defineProperty(window, key, own);
    const { target } = installOn({}, window);
    target[key] = value;
    expect([(window as unknown as G)[key], target[key]]).toEqual(expected);
  });
});

describe("uninstall() restores the target as it was before installGlobals", () => {
  test("a key defined twice in one installation (a `name` getter on Window.prototype) is put back to its state before the first definition", () => {
    // Window.prototype's attributes are collected once per process, at the first installGlobals.
    const domUrl = new URL("../../src/index.ts", import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      const { createWindow, installGlobals, Window } = await import(${JSON.stringify(domUrl)});
      const window = createWindow();
      Object.defineProperty(Window.prototype, "name", { get() { return ""; }, set() {}, configurable: true });
      const target = {};
      installGlobals(window, target)();
      assert.deepEqual(Reflect.ownKeys(target), []);
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 10_000 });
  });

  test("an installed key made non-configurable by the test leaves every other key and the profile's prototype members restored", () => {
    const hostEvent = function Event() {};
    const window = createWindow({ compat: "modern" });
    const target: G = { Event: hostEvent };
    const uninstall = installGlobals(window, target);
    const prototype = (target.HTMLElement as { prototype: object }).prototype;
    expect("inert" in prototype).toBe(true);
    Object.defineProperty(target, "name", { configurable: false });
    uninstall();
    window.close();
    expect(target.Event).toBe(hostEvent);
    expect(Reflect.ownKeys(target)).toEqual(["Event", "name"]);
    expect("inert" in prototype).toBe(false);
  });
});

describe("window creation cost", () => {
  test("creating a window allocates no per-window interface objects", () => {
    const a = createWindow() as unknown as G;
    expect(Object.hasOwn(a, "HTMLElement")).toBe(false);
    expect(Object.hasOwn(a, "location")).toBe(false);
  });
});

describe("compat profiles — src/window/compat.ts (jsdom parity, docs/deviations.md)", () => {
  test("jsdom (the default) leaves out ResizeObserver, visualViewport and the inert IDL attribute, and has what the latest jsdom has", () => {
    const { target } = installOn();
    for (const name of ["ResizeObserver", "ResizeObserverEntry", "visualViewport"])
      expect(name in target, name).toBe(false);
    for (const name of ["PointerEvent", "matchMedia", "MediaQueryList", "MediaQueryListEvent", "WebKitCSSMatrix"])
      expect(name in target, name).toBe(true);
    expect("onpointerdown" in target).toBe(true);
    expect("inert" in (target.HTMLElement as { prototype: object }).prototype).toBe(false);
  });

  test('"jsdom-30", the jsdom profile\'s earlier name, resolves to it', () => {
    const { target } = installOn({}, createWindow({ compat: "jsdom-30" }));
    expect(typeof target.matchMedia).toBe("function");
    expect("ResizeObserver" in target).toBe(false);
  });

  test("modern installs everything, and uninstall() takes the modern-only members off the shared prototypes again", () => {
    const { target, window, uninstall } = installOn({}, createWindow({ compat: "modern" }));
    for (const name of ["matchMedia", "MediaQueryList", "ResizeObserver", "visualViewport", "PointerEvent"])
      expect(name in target, name).toBe(true);
    const el = window.document.createElement("div");
    expect((el as unknown as { inert: boolean }).inert).toBe(false);
    (el as unknown as { inert: boolean }).inert = true;
    // https://html.spec.whatwg.org/#dom-inert reflects the content attribute.
    expect(el.getAttribute("inert")).toBe("");
    uninstall();
    expect("inert" in el).toBe(false);
    expect(el.hasAttribute("inert")).toBe(true);
  });

  test("the Document hit-test methods are modern only: axe-core's isModalOpen must find none under the jsdom profiles (downstream/radix)", () => {
    // jest-axe's aria-hidden-focus on Radix's Dialog: with `document.elementsFromPoint` missing
    // the check throws and is incomplete, as on jsdom; an empty result made it a violation.
    for (const compat of ["jsdom", "jsdom-26"] as const) {
      const window = createWindow({ compat });
      const uninstall = installGlobals(window, {});
      try {
        expect("elementsFromPoint" in window.document || "elementFromPoint" in window.document, compat).toBe(false);
        // The DocumentOrShadowRoot pair on a shadow root was there before and stays.
        const root = window.document.createElement("div").attachShadow({ mode: "open" });
        expect(root.elementsFromPoint(0, 0)).toEqual([]);
      } finally {
        uninstall();
        window.close();
      }
    }
    const { window } = installOn({}, createWindow({ compat: "modern" }));
    expect(window.document.elementsFromPoint(0, 0)).toEqual([]);
    expect(window.document.elementFromPoint(0, 0)).toBeNull();
  });

  test("jsdom-26 leaves out PointerEvent and every onpointer* handler (global and prototypes); uninstall() restores them", () => {
    const { target, window, uninstall } = installOn({}, createWindow({ compat: "jsdom-26" }));
    expect("PointerEvent" in target).toBe(false);
    expect("onpointerdown" in target).toBe(false);
    expect("ongotpointercapture" in target).toBe(false);
    for (const name of ["matchMedia", "MediaQueryList", "WebKitCSSMatrix"]) expect(name in target, name).toBe(false);
    for (const iface of ["HTMLElement", "SVGElement", "Document"]) {
      expect("onpointerup" in (target[iface] as { prototype: object }).prototype, iface).toBe(false);
    }
    expect("onclick" in window.document.body!).toBe(true);
    uninstall();
    expect("onpointerup" in window.document.body!).toBe(true);
  });

  test("an unknown profile is a TypeError naming the valid ones", () => {
    expect(() => createWindow({ compat: "jsdom-99" as never })).toThrow(
      new TypeError('Unknown compat profile "jsdom-99": expected "jsdom-26", "jsdom", "modern".'),
    );
  });
});
