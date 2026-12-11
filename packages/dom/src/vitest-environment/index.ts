// Vitest environment for @ctrl/dom, published as `@ctrl/dom/vitest-environment` and loaded by path
// by the `ctrlDom()` plugin (./plugin.ts, `@ctrl/dom/vitest`), which also answers for the name
// "ctrl-dom":
//
//   // vitest.config.ts
//   export default defineConfig({ plugins: [ctrlDom({ url: "http://localhost:3000/", width: 1280 })] });
//
// or per file: `// @vitest-environment ctrl-dom`. Vitest passes a docblock's
// `@vitest-environment-options` under the environment's name, hence the "ctrl-dom" key; `ctrlDom`
// is accepted too. A docblock with options but no `@vitest-environment` files them under the
// configured environment, which the plugin sets to this module's path.
//
// Setup creates one window and makes it the worker's global (installGlobals); teardown closes
// it (cancelling its pending animation frames, idle callbacks and tasks) and restores every
// global it replaced. React's IS_REACT_ACT_ENVIRONMENT is left to the testing library.

import { fileURLToPath } from "node:url";
import { constants as vmConstants, createContext, type Context } from "node:vm";
import type { Environment } from "vitest/runtime";
import type { CompatOption, WindowOptions } from "@ctrl/dom";
import { requireCached } from "../window/v8-cache.ts";

type Dom = typeof import("@ctrl/dom");
type Internal = typeof import("@ctrl/dom/internal");

let dom: Dom | null = null;
let internal: Internal | null = null;

/**
 * Imports the DOM on the worker's first setup. Every Vitest worker pays this import (jsdom-startup
 * README: isolated forks start a fresh worker per file; vitest-pool-fastforks makes that cheap).
 *
 * When running from the built `dist/` bundle, loads the single CJS core chunk through our
 * persistent V8 bytecode cache (`v8-cache.ts`), cutting parse+compile from ~12.5 ms to ~1.7 ms
 * per isolated worker without NODE_COMPILE_CACHE's exit flush overhead.
 */
async function load(): Promise<void> {
  if (dom !== null) return;
  if (import.meta.url.endsWith(".js")) {
    dom = requireCached(import.meta.url, "../dom/index.cjs") as Dom;
    internal = requireCached(import.meta.url, "../dom/internal.cjs") as Internal;
    return;
  }
  [dom, internal] = await Promise.all([import("@ctrl/dom"), import("@ctrl/dom/internal")]);
}

export interface CtrlDomEnvironmentOptions extends Omit<WindowOptions, "shareStorageWith"> {
  /**
   * Skip idle time (default true): timers live on a virtual clock that jumps to the next timer
   * whenever the event loop has nothing else to do (no pending immediates, no I/O), with Date and
   * performance.now() advancing by the same amount. `false` keeps real-time timers. The
   * CTRL_DOM_TIME_SKIP environment variable ("0"/"1") overrides it. See
   * @ctrl/dom window/clock.ts.
   */
  timeSkip?: boolean;
  /**
   * APIs beyond jsdom's (@ctrl/dom window/compat.ts): "jsdom" (default, what Vitest's jsdom
   * environment exposes with the latest jsdom; "jsdom-30" is its earlier name), "jsdom-26"
   * (jest-environment-jsdom 30's) or "modern" (everything, including ResizeObserver and the
   * `inert` IDL attribute).
   */
  compat?: CompatOption;
}

/** Same default URL as Vitest's jsdom and happy-dom environments. */
const DEFAULT_URL = "http://localhost:3000/";

/** The environment by path, as the ctrlDom() plugin configures it. */
const SELF = fileURLToPath(import.meta.url);

/** This environment's options out of Vitest's `environmentOptions` (see the header). */
function ownOptions(options: Record<string, unknown> | undefined): CtrlDomEnvironmentOptions {
  return (options?.["ctrl-dom"] ?? options?.ctrlDom ?? options?.[SELF] ?? {}) as CtrlDomEnvironmentOptions;
}

function windowOptions(options: Record<string, unknown>): WindowOptions {
  const { timeSkip: _timeSkip, ...rest } = ownOptions(options);
  return { ...rest, compat: rest.compat ?? "jsdom", url: rest.url ?? DEFAULT_URL };
}

// Host globals a fresh vm context needs (the window itself supplies the DOM).
const VM_HOST_GLOBALS = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "queueMicrotask",
  "structuredClone",
  "atob",
  "btoa",
  "fetch",
  "crypto",
  "performance",
  "URL",
  "URLSearchParams",
  "AbortController",
  "AbortSignal",
  "Blob",
  "File",
  "TextEncoder",
  "TextDecoder",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "Headers",
  "Request",
  "Response",
  "FormData",
  "BroadcastChannel",
  "MessageChannel",
  "MessagePort",
  "WebSocket",
  "DOMException",
  "Buffer",
];

const environment: Environment = {
  name: "ctrl-dom",
  viteEnvironment: "client",
  // Setup takes well under a millisecond; prewarming would only compete with the worker.
  prewarmModules: false,

  async setup(global, options) {
    await load();
    const { createWindow, installGlobals } = dom!;
    const {
      DOM_MODULES,
      forwardNotImplemented,
      installClock,
      publishDomModules,
      reportUncaughtToHost,
      resolveTimeSkip,
      setNotImplementedHandler,
      setUncaughtExceptionHandler,
      subscribeTestFailures,
      VirtualClock,
    } = internal!;
    const window = createWindow(windowOptions(options));
    const uninstall = installGlobals(window, global);
    publishDomModules(global, { dom: dom!, internal: internal! });
    // The worker's timers, Date and performance move onto the virtual clock until teardown
    // (Vitest's own runner keeps the timers it captured at startup).
    const clock = installClock(new VirtualClock({ skip: resolveTimeSkip(ownOptions(options).timeSkip) }), global);
    // No interface snapshot here: Vitest runs setup/teardown once per worker (on "start"/"stop"),
    // so a restore at teardown could never sit between two files — every file the worker runs
    // shares this window, as with jsdom's environment.
    setUncaughtExceptionHandler(reportUncaughtToHost);
    setNotImplementedHandler(forwardNotImplemented((global as { console: Console }).console));
    // @ctrl/sentry-tests' failure reports get the accessibility snapshot and the clock.
    const unsubscribeFailures = subscribeTestFailures(() => window.document);
    return {
      teardown() {
        unsubscribeFailures();
        setUncaughtExceptionHandler(null);
        setNotImplementedHandler(null);
        clock.uninstall();
        window.close();
        uninstall();
        delete (global as Record<PropertyKey, unknown>)[DOM_MODULES];
      },
    };
  },

  async setupVM(options) {
    await load();
    const { createWindow, installGlobals } = dom!;
    const {
      bridgeErrorRealms,
      captureInterfaceBaseline,
      defineLazyGlobal,
      forwardNotImplemented,
      guardInterfaceDefinitions,
      installClock,
      publishDomModules,
      reportUncaughtToHost,
      resolveTimeSkip,
      restoreInterfaces,
      setNotImplementedHandler,
      setUncaughtExceptionHandler,
      subscribeTestFailures,
      VirtualClock,
    } = internal!;
    const window = createWindow(windowOptions(options));
    // https://nodejs.org/api/vm.html#vmconstantsdont_contextify: the new realm's own global object
    // (usable wherever a contextified object is), so global lookups in test and app code are
    // ordinary property loads instead of going through the contextified sandbox's interceptors.
    const context: Context = createContext(vmConstants.DONT_CONTEXTIFY);
    const ctx = context as Record<string, unknown>;
    const host = globalThis as unknown as Record<string, unknown>;
    for (const name of VM_HOST_GLOBALS) {
      // Forwarded on first read: in Node 26 most of these (fetch, Request, FormData, the streams,
      // crypto, MessageChannel...) are lazy, and reading one builds it (undici alone is ~130
      // modules). Most files never touch them, and the window replaces several right below.
      if (!Object.hasOwn(host, name)) continue;
      defineLazyGlobal(ctx, host, name, false);
    }
    // Teardown restores the shared prototypes to their state before any VM profile was applied.
    captureInterfaceBaseline();
    const uninstall = installGlobals(window, context as Record<PropertyKey, unknown>);
    publishDomModules(context, { dom: dom!, internal: internal! });
    bridgeErrorRealms(ctx);
    // The file's timers live on its own virtual clock: disposing it at teardown drops pending
    // ones, so they cannot keep the discarded context alive in the long-lived worker.
    const clock = installClock(
      new VirtualClock({ skip: resolveTimeSkip(ownOptions(options).timeSkip) }),
      context as Record<PropertyKey, unknown>,
    );
    // Definitions on interface objects stay configurable, so teardown can undo them.
    guardInterfaceDefinitions(context as never);
    setUncaughtExceptionHandler(reportUncaughtToHost);
    // Vitest's jsdom setupVM builds its JSDOM in the worker's realm: the host console.
    setNotImplementedHandler(forwardNotImplemented(console));
    const unsubscribeFailures = subscribeTestFailures(() => window.document);
    return {
      getVmContext() {
        return context;
      },
      teardown() {
        unsubscribeFailures();
        setUncaughtExceptionHandler(null);
        setNotImplementedHandler(null);
        clock.clock.dispose();
        window.close();
        uninstall();
        restoreInterfaces();
      },
    };
  },
};

export default environment;
