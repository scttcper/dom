/**
 * @ctrl/dom-jest-environment's global surface and teardown, compared with jest-environment-jsdom
 * (@jest/environment-jsdom-abstract 30, whose global is a jsdom window).
 *
 * Specs / reference behavior:
 *   HTML Standard — Timers, the map of active timers belongs to the global:
 *     https://html.spec.whatwg.org/#timers; closing it: https://html.spec.whatwg.org/#close-a-browsing-context
 *     (jsdom: lib/jsdom/browser/Window.js stopAllTimers(), called by window.close(), which
 *     jest-environment-jsdom's teardown calls)
 *   HTML Standard — animation frames run from the event loop, not from timers:
 *     https://html.spec.whatwg.org/#run-the-animation-frame-callbacks (jsdom's frame interval is
 *     its own realm's setInterval, which fake timers on the window global do not replace)
 *   Fetch Standard — https://fetch.spec.whatwg.org/#fetch-method (jsdom implements none of
 *     fetch/Request/Response; jest-environment-jsdom adds none)
 *   jsdom — JSDOM#reconfigure: https://github.com/jsdom/jsdom#reconfiguring-the-jsdom-with-reconfiguresettings
 *     (jest-environment-jsdom exposes the JSDOM object as `environment.dom`)
 *   XMLHttpRequest Standard — https://xhr.spec.whatwg.org/#the-send()-method (jsdom's window
 *     has XMLHttpRequest; axios's browser build, which the "browser" export condition selects,
 *     needs it since fetch is absent)
 *   node:diagnostics_channel (https://nodejs.org/api/diagnostics_channel.html), the channel
 *     @ctrl/sentry-tests publishes failed tests on
 *   Web IDL — interface objects (https://webidl.spec.whatwg.org/#es-interfaces): shared by every
 *     file of a worker here (docs/deviations.md), so teardown undoes a file's changes to them
 *     before the next file's environment is constructed (Jest's environment contract: constructor
 *     → setup → teardown per test file, https://jestjs.io/docs/configuration#testenvironment-string)
 *   jest-environment-node — Node's globals on the file's global
 *     (https://github.com/jestjs/jest/blob/v30.5.2/packages/jest-environment-node/src/index.ts)
 */
import { channel } from "node:diagnostics_channel";
import { createServer } from "node:http";
import { describe, expect, test, vi } from "vitest";
import { constants as vmConstants, createContext, runInContext } from "node:vm";
import { HTMLElement, Node } from "@ctrl/dom";
import CtrlDomEnvironment from "../src/index.ts";

type AnyGlobal = Record<string, any>;

function environment(
  testEnvironmentOptions: Record<string, unknown> = {},
  Environment: typeof CtrlDomEnvironment = CtrlDomEnvironment,
): CtrlDomEnvironment {
  return new Environment(
    {
      globalConfig: {},
      projectConfig: { testEnvironmentOptions, globals: {}, fakeTimers: {}, testPath: "x.test.js" },
    } as never,
    { console, docblockPragmas: {}, testPath: "x.test.js" } as never,
  );
}

async function withEnvironment(
  options: Record<string, unknown>,
  body: (env: CtrlDomEnvironment, global: AnyGlobal) => void | Promise<void>,
  Environment: typeof CtrlDomEnvironment = CtrlDomEnvironment,
): Promise<void> {
  const env = environment(options, Environment);
  await env.setup();
  try {
    await body(env, env.global as unknown as AnyGlobal);
  } finally {
    await env.teardown();
  }
}

describe("fetch primitives — https://fetch.spec.whatwg.org/#fetch-method", () => {
  test("fetch, Request and Response are absent like under jest-environment-jsdom; Headers stays (jsdom has it)", async () => {
    await withEnvironment({}, (_env, global) => {
      expect([typeof global.fetch, typeof global.Request, typeof global.Response]).toEqual([
        "undefined",
        "undefined",
        "undefined",
      ]);
      expect(typeof global.Headers).toBe("function");
      expect(typeof global.FormData).toBe("function");
      expect(typeof global.window.fetch).toBe("undefined");
    });
  });

  test("testEnvironmentOptions.nodeFetch keeps Node's", async () => {
    await withEnvironment({ nodeFetch: true }, (_env, global) => {
      expect(global.fetch).toBe(fetch);
      expect(global.Request).toBe(Request);
      expect(global.Response).toBe(Response);
    });
  });
});

describe("task scheduling globals — https://github.com/facebook/react/blob/main/packages/scheduler/src/forks/Scheduler.js (schedulePerformWorkUntilDeadline)", () => {
  test.for([false, true])(
    "with nodeFetch: %s, setImmediate, clearImmediate and MessageChannel are absent like under jest-environment-jsdom, so React's scheduler runs on setTimeout",
    async (nodeFetch) => {
      await withEnvironment({ nodeFetch }, (_env, global) => {
        expect(["setImmediate", "clearImmediate", "MessageChannel"].filter((name) => name in global)).toEqual([]);
        expect(typeof global.setTimeout).toBe("function");
      });
    },
  );
});

/**
 * A separate instance of the environment module, with its own per-worker state (the host
 * snapshot of Node's globals is taken by its first environment); it shares @ctrl/dom.
 */
async function freshEnvironmentClass(tag: string): Promise<typeof CtrlDomEnvironment> {
  return ((await import(/* @vite-ignore */ `../src/index.ts?${tag}`)) as { default: typeof CtrlDomEnvironment })
    .default;
}

// jest-environment-node snapshots the host's globals once per worker (its module-level
// `nodeGlobals`) and defines them on each file's global in the host's order
// (https://github.com/jestjs/jest/blob/v30.5.2/packages/jest-environment-node/src/index.ts); so does
// this environment, with fetch/Request/Response left out unless nodeFetch is set.
const NODE_GLOBAL_DENY = new Set(["GLOBAL", "root", "global", "globalThis", "Buffer", "ArrayBuffer", "Uint8Array"]);
NODE_GLOBAL_DENY.add("jest-symbol-do-not-touch").add("localStorage").add("sessionStorage");

/** Names the environment copies from the host: not denied, not already one of a new realm's own. */
function copiedNames(names: string[]): string[] {
  const realmOwn = new Set(Object.getOwnPropertyNames(createContext(vmConstants.DONT_CONTEXTIFY)));
  return names.filter((name) => !NODE_GLOBAL_DENY.has(name) && !realmOwn.has(name));
}

describe("Node's globals on the file's global — one host snapshot per worker, installed in host order", () => {
  test.for([false, true])(
    "with nodeFetch: %s, the global's own names are in the host's order (configurable and non-configurable host globals interleaved)",
    async (nodeFetch, { onTestFinished }) => {
      const Environment = await freshEnvironmentClass(`order-${nodeFetch}`);
      const host = globalThis as unknown as AnyGlobal;
      const [early, middle, late] = ["Early", "Middle", "Late"].map((n) => `__ctrlDomOrder${n}${nodeFetch}`);
      host[early] = 1;
      // Non-configurable, so it stays on this file's worker (the name is unique to this test).
      Object.defineProperty(host, middle, { value: 2, writable: false, enumerable: true, configurable: false });
      host[late] = 3;
      onTestFinished(() => {
        delete host[early];
        delete host[late];
      });
      await withEnvironment(
        { nodeFetch },
        (_env, global) => {
          const own = copiedNames(Object.getOwnPropertyNames(global));
          const hostNames = copiedNames(Object.getOwnPropertyNames(globalThis));
          const ownSet = new Set(own);
          const hostSet = new Set(hostNames);
          expect(own.filter((name) => hostSet.has(name))).toEqual(hostNames.filter((name) => ownSet.has(name)));
          expect(own.filter((name) => [early, middle, late].includes(name))).toEqual([early, middle, late]);
        },
        Environment,
      );
    },
  );

  test.for([
    [false, true],
    [true, false],
  ])(
    "a host global added after the first nodeFetch: %s environment is absent from the first nodeFetch: %s environment too",
    async ([first, second], { onTestFinished }) => {
      const Environment = await freshEnvironmentClass(`snapshot-${first}`);
      await withEnvironment({ nodeFetch: first }, () => {}, Environment);
      const host = globalThis as unknown as AnyGlobal;
      const name = `__ctrlDomAddedAfterSnapshot${first}`;
      host[name] = "added later";
      onTestFinished(() => {
        delete host[name];
      });
      await withEnvironment(
        { nodeFetch: second },
        (_env, global) => {
          expect(Object.hasOwn(global, name)).toBe(false);
        },
        Environment,
      );
    },
  );
});

describe("environment.dom.reconfigure — https://github.com/jsdom/jsdom#reconfiguring-the-jsdom-with-reconfiguresettings", () => {
  test("reconfigure({ url }) replaces the document URL without navigating", async () => {
    await withEnvironment({}, (env, global) => {
      expect(env.dom!.window).toBe(env.ctrlDomWindow);
      const length = global.history.length;
      env.dom!.reconfigure({ url: "https://sentry.io/organizations/org-slug/issues/?project=1#hash" });
      expect(global.location.href).toBe("https://sentry.io/organizations/org-slug/issues/?project=1#hash");
      expect(global.location.pathname).toBe("/organizations/org-slug/issues/");
      expect(global.document.URL).toBe(global.location.href);
      expect(global.history.length).toBe(length);
    });
  });

  test("an unparsable URL throws jsdom's TypeError; unsupported settings throw", async () => {
    await withEnvironment({}, (env) => {
      expect(() => env.dom!.reconfigure({ url: "not a url" })).toThrow(
        new TypeError('Could not parse "not a url" as a URL'),
      );
      expect(() => env.dom!.reconfigure({ windowTop: {} })).toThrow(TypeError);
    });
  });

  test("dom is released at teardown", async () => {
    const env = environment();
    await env.setup();
    await env.teardown();
    expect(env.dom).toBeNull();
  });
});

describe("timers belong to the window — https://html.spec.whatwg.org/#close-a-browsing-context", () => {
  test("timers a test file left pending never run after teardown; later ones are not scheduled", async () => {
    const env = environment();
    await env.setup();
    const global = env.global as unknown as AnyGlobal;
    let fired = 0;
    global.setTimeout(() => fired++, 5);
    global.setInterval(() => fired++, 5);
    global.window.setTimeout(() => fired++, 5);
    await env.teardown();
    expect(global.setTimeout(() => fired++, 1)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fired).toBe(0);
  });

  test("timers keep working during the file, with arguments and util.promisify", async () => {
    await withEnvironment({}, async (_env, global) => {
      const value = await new Promise((resolve) => global.setTimeout(resolve, 1, "arg"));
      expect(value).toBe("arg");
      const { promisify } = await import("node:util");
      expect(await promisify(global.setTimeout)(1, "p")).toBe("p");
      expect(global.setTimeout.name).toBe("setTimeout");
    });
  });

  test("modern and legacy fake timers install over the tracked timers and restore them", async () => {
    await withEnvironment({}, (env, global) => {
      const real = { setTimeout: global.setTimeout, setInterval: global.setInterval };
      env.fakeTimersModern!.useFakeTimers();
      expect(global.setTimeout).not.toBe(real.setTimeout);
      let calls = 0;
      global.setTimeout(() => calls++, 10);
      global.requestAnimationFrame(() => calls++);
      env.fakeTimersModern!.advanceTimersByTime(20);
      expect(calls).toBe(2);
      env.fakeTimersModern!.useRealTimers();
      expect(global.setTimeout).toBe(real.setTimeout);

      env.fakeTimers!.useFakeTimers();
      expect(global.setTimeout).not.toBe(real.setTimeout);
      global.setTimeout(() => calls++, 10);
      env.fakeTimers!.runAllTimers();
      expect(calls).toBe(3);
      env.fakeTimers!.useRealTimers();
      expect(global.setTimeout).toBe(real.setTimeout);
      expect(global.setInterval).toBe(real.setInterval);
    });
  });
});

describe("animation frames — https://html.spec.whatwg.org/#run-the-animation-frame-callbacks", () => {
  test("a frame requested through a requestAnimationFrame captured before fake timers (framer-motion's frame loop) runs on the window's own timers: advancing the fakes does not run it, and it still runs after useRealTimers()", async () => {
    await withEnvironment({}, async (env, global) => {
      const requestFrame = global.requestAnimationFrame;
      env.fakeTimersModern!.useFakeTimers();
      let frames = 0;
      requestFrame(() => frames++);
      env.fakeTimersModern!.advanceTimersByTime(20);
      expect(frames).toBe(0);
      env.fakeTimersModern!.useRealTimers();
      await new Promise((resolve) => global.setTimeout(resolve, 50));
      expect(frames).toBe(1);
    });
  });
});

describe("XMLHttpRequest — https://xhr.spec.whatwg.org/#the-send()-method", () => {
  test("the test global's XMLHttpRequest completes a request against the environment's window URL", async () => {
    const server = createServer((req, res) => res.end(`got ${req.url}`));
    await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
    const url = `http://localhost:${(server.address() as { port: number }).port}/app/`;
    try {
      await withEnvironment({ url }, async (_env, global) => {
        const xhr = new global.XMLHttpRequest();
        const done = new Promise((resolve) => xhr.addEventListener("loadend", resolve));
        xhr.open("GET", "data.json");
        xhr.send();
        await done;
        expect([xhr.readyState, xhr.status, xhr.responseText]).toEqual([4, 200, "got /app/data.json"]);
      });
    } finally {
      server.close();
    }
  });
});

describe("compat profiles — @ctrl/dom src/window/compat.ts", () => {
  test("jsdom-26 by default, like jest-environment-jsdom 30: no PointerEvent or onpointer* handlers, no matchMedia", async () => {
    await withEnvironment({}, (_env, global) => {
      expect(typeof global.PointerEvent).toBe("undefined");
      expect("onpointerdown" in global).toBe(false);
      expect("onpointerdown" in global.document.body).toBe(false);
      expect(typeof global.MouseEvent).toBe("function");
      expect("matchMedia" in global).toBe(false);
    });
  });

  test('compat: "jsdom" exposes PointerEvent and matchMedia (environments built on the latest jsdom)', async () => {
    await withEnvironment({ compat: "jsdom", width: 1200 }, (_env, global) => {
      expect(new global.PointerEvent("pointerdown", { pointerType: "touch" }).pointerType).toBe("touch");
      expect("onpointerdown" in global.document.body).toBe(true);
      expect(global.matchMedia("(min-width: 1000px)").matches).toBe(true);
      expect("ResizeObserver" in global).toBe(false);
    });
  });

  test('compat: "jsdom-30", the jsdom profile\'s earlier name, installs the jsdom profile', async () => {
    await withEnvironment({ compat: "jsdom-30" }, (_env, global) => {
      expect(typeof global.PointerEvent).toBe("function");
      expect(typeof global.matchMedia).toBe("function");
    });
  });

  test('compat: "modern" exposes ResizeObserver and the inert IDL attribute', async () => {
    await withEnvironment({ compat: "modern" }, (_env, global) => {
      expect(typeof global.ResizeObserver).toBe("function");
      expect(global.document.createElement("div").inert).toBe(false);
    });
  });

  const proto = HTMLElement.prototype;
  const descriptors = () => ["inert", "onpointerdown"].map((name) => Object.getOwnPropertyDescriptor(proto, name));

  test("files with different profiles in one worker each see their own prototypes (teardown restores the baseline)", async () => {
    await withEnvironment({}, (_env, global) => {
      expect(global.HTMLElement.prototype).toBe(proto);
      expect("inert" in proto).toBe(false);
      expect("onpointerdown" in proto).toBe(false);
    });
    const baseline = descriptors();
    await withEnvironment({ compat: "modern" }, (_env, global) => {
      expect(global.HTMLElement.prototype).toBe(proto);
      expect("inert" in proto).toBe(true);
    });
    expect(descriptors()).toEqual(baseline);
    await withEnvironment({ compat: "jsdom" }, (_env, global) => {
      expect(global.HTMLElement.prototype).toBe(proto);
      expect("inert" in proto).toBe(false);
      expect("onpointerdown" in proto).toBe(true);
    });
    expect(descriptors()).toEqual(baseline);
  });

  test("a later file's profile adds back members an earlier jsdom-26 file removed, and its teardown takes them off again", async () => {
    await withEnvironment({}, (_env, global) => {
      expect(global.HTMLElement.prototype).toBe(proto);
      expect("onpointerdown" in proto).toBe(false);
    });
    const baseline = descriptors();
    await withEnvironment({ compat: "modern" }, (_env, global) => {
      expect(global.HTMLElement.prototype).toBe(proto);
      expect("inert" in proto).toBe(true);
      expect("onpointerdown" in proto).toBe(true);
      expect(typeof global.document.body.onpointerdown).toBe("object");
    });
    expect(descriptors()).toEqual(baseline);
  });
});

// jest-environment-jsdom-abstract 30 wires jsdom's virtual console with `sendTo(console,
// { omitJSDOMErrors: true })` on jsdom 26 and `forwardTo(console)` on jsdom 27+, then adds its own
// "jsdomError" listener, `console.error(error)`. jsdom 27+'s forwardTo prints `error.message` for a
// "not-implemented" jsdomError.
// https://github.com/jestjs/jest/blob/v30.4.1/packages/jest-environment-jsdom-abstract/src/index.ts
// https://github.com/jsdom/jsdom/blob/31.1.0/lib/jsdom/virtual-console.js (forwardTo)
describe("jsdom 'Not implemented' diagnostics on the test file's console, as jest-environment-jsdom forwards them", () => {
  test('compat: "jsdom" logs the message alone, then the Error (forwardTo, then the jsdomError listener)', async () => {
    await withEnvironment({ compat: "jsdom" }, (_env, global) => {
      const error = vi.fn();
      global.console = { error };
      global.alert("hi");
      expect(error.mock.calls.map((args) => args.length)).toEqual([1, 1]);
      expect(error.mock.calls[0][0]).toBe("Not implemented: Window's alert() method");
      expect(error.mock.calls[1][0]).toBeInstanceOf(Error);
      expect(error.mock.calls[1][0].message).toBe("Not implemented: Window's alert() method");
    });
  });

  test("jsdom-26 (default) logs only the Error (sendTo omits jsdom errors; the jsdomError listener logs it)", async () => {
    await withEnvironment({}, (_env, global) => {
      const error = vi.fn();
      global.console = { error };
      global.alert("hi");
      expect(error.mock.calls.map((args) => args.length)).toEqual([1]);
      expect(error.mock.calls[0][0].message).toBe("Not implemented: window.alert");
    });
  });
});

describe("interface isolation — definitions on shared interface objects stay undoable", () => {
  test("Object.defineProperties on a prototype from the test realm defines a configurable property, removed at teardown", async () => {
    let proto: object | null = null;
    await withEnvironment({}, (_env, global) => {
      proto = global.ShadowRoot.prototype;
      global.Object.defineProperties(proto, { outerHTML: { get: () => "patched" } });
      expect(Object.getOwnPropertyDescriptor(proto, "outerHTML")!.configurable).toBe(true);
    });
    expect(Object.hasOwn(proto!, "outerHTML")).toBe(false);
  });
});

type InterfaceMutation = (env: CtrlDomEnvironment, global: AnyGlobal, run: (code: string) => unknown) => void;

describe("interface isolation — teardown restores every property of the shared interface objects (https://webidl.spec.whatwg.org/#es-interfaces), however a file changed it", () => {
  // Test tooling runs in the worker's realm, not the file's: jest-mock's spyOn calls the outer
  // realm's Object.defineProperty, so the file realm's guarded defineProperty never sees it.
  test.each<[string, (global: AnyGlobal) => object, PropertyKey, InterfaceMutation]>([
    [
      "jest-mock spyOn(HTMLElement.prototype, 'offsetWidth', 'get') (outer-realm Object.defineProperty)",
      (g) => g.HTMLElement.prototype,
      "offsetWidth",
      (env, g) =>
        env
          .moduleMocker!.spyOn(g.HTMLElement.prototype as { offsetWidth: number }, "offsetWidth", "get")
          .mockReturnValue(123),
    ],
    [
      "an outer-realm Object.defineProperty replacing a getter",
      (g) => g.HTMLElement.prototype,
      "offsetTop",
      (_env, g) => Object.defineProperty(g.HTMLElement.prototype, "offsetTop", { configurable: true, get: () => 123 }),
    ],
    [
      "an outer-realm Reflect.defineProperty replacing a getter",
      (g) => g.Element.prototype,
      "clientWidth",
      (_env, g) => Reflect.defineProperty(g.Element.prototype, "clientWidth", { configurable: true, get: () => 456 }),
    ],
    [
      "the file realm's __defineGetter__",
      (g) => g.HTMLElement.prototype,
      "offsetLeft",
      (_env, _g, run) => run(`HTMLElement.prototype.__defineGetter__("offsetLeft", () => 789)`),
    ],
    [
      "an outer-realm Object.defineProperty replacing only the setter",
      (g) => g.HTMLInputElement.prototype,
      "value",
      (_env, g) => Object.defineProperty(g.HTMLInputElement.prototype, "value", { set() {} }),
    ],
    [
      "an outer-realm Object.defineProperty making a method non-writable (same value)",
      (g) => g.Node.prototype,
      "appendChild",
      (_env, g) => Object.defineProperty(g.Node.prototype, "appendChild", { writable: false }),
    ],
    [
      "an outer-realm Object.defineProperty flipping a method's enumerable flag (same value)",
      (g) => g.Node.prototype,
      "removeChild",
      (_env, g) =>
        Object.defineProperty(g.Node.prototype, "removeChild", {
          enumerable: !Object.getOwnPropertyDescriptor(g.Node.prototype, "removeChild")!.enumerable,
        }),
    ],
    [
      "an outer-realm Object.defineProperty replacing Document.prototype.title's getter",
      (g) => g.Document.prototype,
      "title",
      (_env, g) => Object.defineProperty(g.Document.prototype, "title", { get: () => "patched" }),
    ],
    [
      "the file realm's Object.defineProperty through a Proxy of the interface object",
      (g) => g.Node,
      "name",
      (_env, _g, run) => run(`Object.defineProperty(new Proxy(Node, {}), "name", { enumerable: true })`),
    ],
    [
      "the file realm's Object.defineProperties with a function as the descriptor map",
      (g) => g.Node.prototype,
      "appendChild",
      (_env, _g, run) =>
        run(
          `Object.defineProperties(Node.prototype, Object.assign(function () {}, { appendChild: { writable: false, configurable: true } }))`,
        ),
    ],
  ])("after %s in one file, the next file sees the pristine descriptor", async (_label, owner, key, mutate) => {
    let pristine: PropertyDescriptor | undefined;
    await withEnvironment({}, (env, global) => {
      pristine = Object.getOwnPropertyDescriptor(owner(global), key);
      mutate(env, global, (code) => runInContext(code, env.getVmContext()!));
      expect(Object.getOwnPropertyDescriptor(owner(global), key)).not.toStrictEqual(pristine);
    });
    await withEnvironment({}, (_env, global) => {
      expect(Object.getOwnPropertyDescriptor(owner(global), key)).toStrictEqual(pristine);
    });
  });

  test("a method replaced by a throwing getter from the outer realm is restored at teardown without calling the getter", async () => {
    const getter = vi.fn(() => {
      throw new Error("the restore must not call a replaced property's getter");
    });
    const pristine = Object.getOwnPropertyDescriptor(Node.prototype, "appendChild");
    const env = environment();
    await env.setup();
    Object.defineProperty((env.global as unknown as AnyGlobal).Node.prototype, "appendChild", {
      configurable: true,
      get: getter,
    });
    await expect(env.teardown()).resolves.toBeUndefined();
    expect(getter).not.toHaveBeenCalled();
    await withEnvironment({}, (_env, global) => {
      expect(Object.getOwnPropertyDescriptor(global.Node.prototype, "appendChild")).toStrictEqual(pristine);
      expect(global.document.body.appendChild(global.document.createElement("p")).tagName).toBe("P");
    });
  });
});

const ERROR_NAMES = [
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
] as const;

/** `instanceof` in the file's realm, for its own errors, a subclass's and the ones our DOM throws (the worker's). */
const instanceofChecks = (name: string) => `(hostError) => {
  class Custom extends ${name} {}
  class Child extends Custom {}
  return {
    hostIsBuiltIn: hostError instanceof ${name},
    hostIsCustom: hostError instanceof Custom,
    builtInIsCustom: new ${name}() instanceof Custom,
    customIsChild: new Custom() instanceof Child,
    childIsCustom: new Child() instanceof Custom,
    childIsBuiltIn: new Child() instanceof ${name},
  };
}`;
const EXPECTED_INSTANCEOF = {
  hostIsBuiltIn: true,
  hostIsCustom: false,
  builtInIsCustom: false,
  customIsChild: false,
  childIsCustom: true,
  childIsBuiltIn: true,
};

describe("errors across realms — https://tc39.es/ecma262/#sec-ordinaryhasinstance", () => {
  test.each(ERROR_NAMES)(
    "a class extending %s accepts only its own instances, while the constructor also accepts the worker's",
    async (name) => {
      await withEnvironment({}, (env) => {
        const check = runInContext(instanceofChecks(name), env.getVmContext()!);
        expect(check(new globalThis[name]("from the worker"))).toEqual(EXPECTED_INSTANCEOF);
      });
    },
  );
});

describe('@ctrl/sentry-tests\' failure reports (its "sentry-tests:failure" channel)', () => {
  test("attaches diagnostics only for its own document and unsubscribes at teardown", async ({ onTestFinished }) => {
    const failures = channel("sentry-tests:failure");
    // Node swaps the channel's prototype as the first subscriber joins or the last leaves.
    const keepActive = () => {};
    failures.subscribe(keepActive);
    onTestFinished(() => {
      failures.unsubscribe(keepActive);
    });
    using subscribe = vi.spyOn(failures, "subscribe");
    using unsubscribe = vi.spyOn(failures, "unsubscribe");
    const publish = (document: unknown) => {
      const message = {
        test: "saves",
        error: new Error("no"),
        document,
        attachments: [] as Array<{ filename: string; data: string }>,
        contexts: {} as Record<string, unknown>,
        waitUntil() {},
      };
      failures.publish(message);
      return message;
    };
    let document: unknown;
    try {
      await withEnvironment({}, async (_env, global) => {
        document = global.document;
        // As the Testing Library a test file loads does, against the environment's DOM instance.
        await import("@ctrl/dom/testing-library");
        global.document.body.innerHTML = "<button>Save</button>";
        const ours = publish(document);
        expect(ours.attachments.map((a) => a.filename)).toEqual(["accessibility-snapshot.txt"]);
        expect(ours.attachments[0].data).toContain('button "Save"');
        expect(ours.contexts.clock).toEqual({ skipped_ms: 0, pending_timers: 0 });
        expect(publish({ body: {} }).attachments).toEqual([]);
      });
      expect(subscribe).toHaveBeenCalledTimes(1);
      expect(unsubscribe).toHaveBeenCalledExactlyOnceWith(subscribe.mock.calls[0][0]);
      expect(publish(document).attachments).toEqual([]);
    } finally {
      for (const [listener] of subscribe.mock.calls) failures.unsubscribe(listener);
    }
  });
});
