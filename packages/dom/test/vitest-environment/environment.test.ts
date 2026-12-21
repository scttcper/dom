/**
 * @ctrl/dom/vitest-environment setup/teardown contract.
 *
 * Spec: HTML Standard — The Window object (the global the environment installs)
 *   https://html.spec.whatwg.org/#the-window-object
 * Vitest Environment interface (vitest/runtime `Environment`: setup → { teardown },
 * setupVM → { getVmContext, teardown }).
 */
import { runInContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";
import environment from "@ctrl/dom/vitest-environment";

describe("Environment object — https://html.spec.whatwg.org/#the-window-object", () => {
  test("is a client environment named ctrl-dom", () => {
    expect(environment.name).toBe("ctrl-dom");
    expect(environment.viteEnvironment).toBe("client");
    expect(typeof environment.setup).toBe("function");
    expect(typeof environment.setupVM).toBe("function");
  });
});

describe("setup(global, options) / teardown", () => {
  test("installs a window on the given global with environmentOptions['ctrl-dom'], and teardown restores it", async () => {
    const global: Record<string, unknown> = { Event: "node-event", setTimeout };
    const env = await environment.setup(global, {
      "ctrl-dom": { url: "http://example.test/a", width: 640, height: 480 },
    });
    expect(global.window).toBe(global);
    expect((global.location as Location).href).toBe("http://example.test/a");
    expect(global.innerWidth).toBe(640);
    expect(global.innerHeight).toBe(480);
    expect(global.Event).not.toBe("node-event");
    expect((global.document as { defaultView: unknown }).defaultView).toBe(global);
    await env.teardown(global);
    expect(global.window).toBeUndefined();
    expect(global.document).toBeUndefined();
    expect(global.Event).toBe("node-event");
    expect(global.setTimeout).toBe(setTimeout);
  });

  test('the jsdom compat profile by default (no ResizeObserver); compat: "modern" exposes it; teardown restores the global', async () => {
    const global: Record<string, unknown> = {};
    let env = await environment.setup(global, {});
    expect("ResizeObserver" in global).toBe(false);
    expect(typeof global.PointerEvent).toBe("function");
    expect(typeof global.matchMedia).toBe("function");
    await env.teardown(global);
    env = await environment.setup(global, { "ctrl-dom": { compat: "modern" } });
    expect(typeof global.ResizeObserver).toBe("function");
    await env.teardown(global);
    expect("ResizeObserver" in global).toBe(false);
  });

  test("setupVM: files with different profiles each see their own prototypes", async () => {
    const proto = () => (vm.getVmContext() as { HTMLElement: { prototype: object } }).HTMLElement.prototype;
    let vm = await environment.setupVM!({ "ctrl-dom": { compat: "modern" } });
    const sharedPrototype = proto();
    expect("inert" in sharedPrototype).toBe(true);
    await vm.teardown();
    expect("inert" in sharedPrototype).toBe(false);
    vm = await environment.setupVM!({ "ctrl-dom": { compat: "jsdom-26" } });
    expect("inert" in proto()).toBe(false);
    expect("onpointerdown" in proto()).toBe(false);
    await vm.teardown();
    vm = await environment.setupVM!({});
    expect("onpointerdown" in proto()).toBe(true);
    await vm.teardown();
  });

  test("jsdom's 'Not implemented' diagnostics go to the console present at setup, as jsdom's default virtual console under Vitest (jsdom 27+: the message)", async () => {
    const setupConsole = { error: vi.fn() };
    const global: Record<string, unknown> = { console: setupConsole };
    let env = await environment.setup(global, {});
    // Vitest swaps in its per-test console after the environment is set up.
    const testConsole = { error: vi.fn() };
    global.console = testConsole;
    (global.alert as (message: string) => void)("hi");
    expect(testConsole.error).not.toHaveBeenCalled();
    expect(setupConsole.error).toHaveBeenCalledWith("Not implemented: Window's alert() method");
    await env.teardown(global);

    setupConsole.error.mockClear();
    global.console = setupConsole;
    env = await environment.setup(global, { "ctrl-dom": { compat: "jsdom-26" } });
    (global.alert as (message: string) => void)("hi");
    expect(setupConsole.error.mock.calls[0][0]).toMatch(/^Error: Not implemented: window\.alert\n/);
    await env.teardown(global);
  });

  test("defaults to Vitest's jsdom/happy-dom URL", async () => {
    const global: Record<string, unknown> = {};
    const env = await environment.setup(global, {});
    expect((global.location as Location).href).toBe("http://localhost:3000/");
    await env.teardown(global);
  });

  test("teardown cancels pending animation frames and tasks created by the window", async () => {
    // The window's frames and tasks live on the environment's virtual clock (@ctrl/dom
    // window/clock.ts), which teardown disposes: nothing pending may run afterwards.
    const global: Record<string, unknown> = {};
    const env = await environment.setup(global, {});
    const frame = vi.fn();
    const message = vi.fn();
    (global.requestAnimationFrame as (cb: () => void) => void)(frame);
    (global.addEventListener as (t: string, cb: () => void) => void)("message", message);
    (global.postMessage as (m: unknown, o: string) => void)("x", "*");
    await env.teardown(global);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(frame).not.toHaveBeenCalled();
    expect(message).not.toHaveBeenCalled();
  });
});

describe("interface isolation between VM-pool test files — https://webidl.spec.whatwg.org/#es-interfaces", () => {
  test("setupVM teardown undoes added, changed and removed properties on shared interface objects", async () => {
    const vm = await environment.setupVM!({});
    const context = vm.getVmContext() as unknown as Record<string, unknown>;
    const HTMLElement = context.HTMLElement as { prototype: Record<string, unknown> } & Record<string, unknown>;
    const Node = context.Node as Record<string, unknown>;
    const focus = HTMLElement.prototype.focus;
    const hiddenDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidden");
    HTMLElement.prototype.scrollIntoViewPatched = () => {};
    HTMLElement.prototype.focus = () => {};
    delete HTMLElement.prototype.hidden;
    Node.EXTRA = 1;
    await vm.teardown();
    expect("scrollIntoViewPatched" in HTMLElement.prototype).toBe(false);
    expect(HTMLElement.prototype.focus).toBe(focus);
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidden")).toEqual(hiddenDesc);
    expect("EXTRA" in Node).toBe(false);
  });
});

describe("errors across realms — https://tc39.es/ecma262/#sec-ordinaryhasinstance", () => {
  test("the context's TypeError accepts the worker's, which our DOM throws; a class extending it accepts only its own", async () => {
    const vm = await environment.setupVM!({});
    const context = vm.getVmContext();
    runInContext("class Custom extends TypeError {}", context);
    const check = runInContext("(error) => [error instanceof TypeError, error instanceof Custom]", context);
    expect(check(new TypeError("from the worker"))).toEqual([true, false]);
    expect(check(runInContext("new TypeError()", context))).toEqual([true, false]);
    expect(check(runInContext("new Custom()", context))).toEqual([true, true]);
    await vm.teardown();
  });
});

describe("setupVM(options)", () => {
  test("returns a vm context whose global is the window, with host timers and URL", async () => {
    const vm = await environment.setupVM!({ "ctrl-dom": { url: "http://localhost:5173/" } });
    const context = vm.getVmContext();
    expect(runInContext("window === globalThis && location.href", context)).toBe("http://localhost:5173/");
    expect(runInContext("document.createElement('p').tagName", context)).toBe("P");
    expect(runInContext("typeof setTimeout + typeof URL + typeof requestAnimationFrame", context)).toBe(
      "functionfunctionfunction",
    );
    await vm.teardown();
    expect(runInContext("typeof document", context)).toBe("undefined");
  });
});
