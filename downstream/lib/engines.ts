// Differential harness for the downstream repros (*/repros): the same scenario on a jsdom window
// (the reference the upstream suites were written against) and on an @ctrl/dom window. jsdom,
// React and Testing Library come from packages/dom's devDependencies.
import { createRequire } from "node:module";
import { describe } from "vitest";
import { createWindow, installGlobals } from "@ctrl/dom";

/** Resolves from packages/dom: React, Testing Library, jsdom. */
export const requireFromReact = createRequire(new URL("../../packages/dom/package.json", import.meta.url));
const { JSDOM } = requireFromReact("jsdom") as { JSDOM: new (html: string, options?: object) => { window: any } };

export type AnyWindow = any;
export type Engine = "jsdom" | "ctrl-dom";

export const engines: Record<Engine, () => AnyWindow> = {
  // The upstream environments (jest-environment-jsdom, Vitest's jsdom) use pretendToBeVisual.
  jsdom: () =>
    new JSDOM("<!doctype html><html><head></head><body></body></html>", {
      url: "http://localhost/",
      pretendToBeVisual: true,
    }).window,
  "ctrl-dom": () => createWindow({ url: "http://localhost/" }),
};

/** describe.each over both engines; `fn` receives a fresh-window factory. */
export function differential(title: string, fn: (make: () => AnyWindow, engine: Engine) => void): void {
  describe.each(["jsdom", "ctrl-dom"] as const)(`${title} [%s]`, (engine) => fn(engines[engine], engine));
}

/** Install a window as globals for scenarios that need global `window`/`document` (React). */
export async function withGlobals<T>(window: AnyWindow, engine: Engine, body: () => T | Promise<T>): Promise<T> {
  if (engine === "ctrl-dom") {
    const uninstall = installGlobals(window, globalThis as never);
    try {
      return await body();
    } finally {
      uninstall();
    }
  }
  const keys = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "HTMLIFrameElement",
    "getComputedStyle",
  ];
  const saved = keys.map((k) => Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys)
    Object.defineProperty(globalThis, k, {
      value: k === "window" ? window : window[k],
      configurable: true,
      writable: true,
    });
  try {
    return await body();
  } finally {
    keys.forEach((k, i) =>
      saved[i] ? Object.defineProperty(globalThis, k, saved[i]!) : delete (globalThis as any)[k],
    );
  }
}
