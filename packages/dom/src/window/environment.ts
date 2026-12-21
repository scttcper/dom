// Shared environment bootstrap helpers for @ctrl/dom/vitest-environment,
// @ctrl/dom-jest-environment and @ctrl/dom/register.

/**
 * Global key under which environments publish the loaded DOM modules so VM-realm imports
 * (Jest, Vitest VM pools) share the outer realm's single DOM instance via release bridges.
 */
export const DOM_MODULES = Symbol.for("ctrl-dom.dom.modules");

export function publishDomModules(target: object, modules: { dom: unknown; internal: unknown }): void {
  Object.defineProperty(target, DOM_MODULES, {
    value: modules,
    configurable: true,
    enumerable: false,
    writable: false,
  });
}

/** Resolve `timeSkip` option with `CTRL_DOM_TIME_SKIP` ("1"/"0") env override (default true). */
export function resolveTimeSkip(option?: boolean): boolean {
  const env = process.env.CTRL_DOM_TIME_SKIP;
  if (env === "1") return true;
  if (env === "0") return false;
  return option !== false;
}

/**
 * Forward a lazy host global onto a VM context: reads from `host` on first access, then settles
 * into an ordinary writable data property (avoiding eager undici/crypto initialization).
 */
export function defineLazyGlobal(
  target: Record<string, unknown>,
  host: Record<string, unknown>,
  name: string,
  enumerable: boolean,
): void {
  const settle = (value: unknown) =>
    Object.defineProperty(target, name, { value, writable: true, enumerable, configurable: true });
  Object.defineProperty(target, name, {
    get() {
      const value = host[name];
      settle(value);
      return value;
    },
    set: settle,
    enumerable,
    configurable: true,
  });
}

const ERROR_CONSTRUCTORS = [
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "EvalError",
  "URIError",
] as const;

/**
 * Make VM-context error constructors accept outer-realm instances from `@ctrl/dom` under
 * `instanceof` / `expect(fn).toThrow(TypeError)` while preserving inner-realm errors.
 * Classes extending them inherit the method, so only the constructor itself (`this`) takes the
 * outer realm's: `new Error() instanceof RequestError` stays false.
 */
export function bridgeErrorRealms(global: Record<string, unknown>): void {
  for (const name of ERROR_CONSTRUCTORS) {
    const inner = global[name] as (new () => unknown) | undefined;
    const outer = globalThis[name] as unknown as new () => unknown;
    if (typeof inner !== "function" || inner === outer) continue;
    Object.defineProperty(inner, Symbol.hasInstance, {
      value(this: unknown, value: unknown) {
        return Function.prototype[Symbol.hasInstance].call(this, value) || (this === inner && value instanceof outer);
      },
      configurable: true,
    });
  }
}

/**
 * Forward unhandled DOM exceptions to the host process as `uncaughtException`.
 * https://html.spec.whatwg.org/#report-an-exception
 */
export function reportUncaughtToHost(error: unknown): void {
  process.emit("uncaughtException", error as Error, "uncaughtException");
}

/**
 * jsdom-compatible "Not implemented" diagnostic forwarder (window/not-implemented.ts):
 * jsdom 27+ prints `error.message`, jsdom 26 prints `error.stack` and `error.detail`.
 * https://github.com/jsdom/jsdom/blob/30.1.3/lib/jsdom/virtual-console.js (forwardTo)
 */
export function forwardNotImplemented(console: Console): (error: Error & { detail?: unknown }, compat: string) => void {
  return (error, compat) => {
    if (compat === "jsdom-26") console.error(error.stack, error.detail);
    else console.error(error.message);
  };
}
