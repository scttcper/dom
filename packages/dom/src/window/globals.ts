// Install a Window as the host global (what test environments do), and undo it.
//
// Model (same as Vitest's jsdom/happy-dom environments): the host global *becomes* the window
// — `window`, `self`, `top`, `parent` and `frames` are the host global itself — and every
// window member is defined on it:
//
//   - interface objects (Node, HTMLElement, Event, ...) as plain data properties, replacing
//     Node's own DOM-ish ones (Event, EventTarget, CustomEvent, MessageEvent, navigator,
//     FormData, ...) while installed. Node's DOMException, timers, URL, fetch, Blob,
//     TextEncoder, streams, crypto, performance, structuredClone ... are kept;
//   - window methods (addEventListener, requestAnimationFrame, matchMedia, ...) as data
//     properties holding functions bound to the window — plain data properties, so
//     @sinonjs/fake-timers (Vitest/Jest fake timers) can replace and restore them;
//   - window attributes (location, innerWidth, localStorage, onresize, ...) as accessors that
//     forward to the window, so `window.innerWidth = 500` reaches matchMedia. Read-only ones
//     are [Replaceable]-style: assigning shadows them with a data property.
//
// `document` is a data property (fast global reads). `document.defaultView` is redirected to
// the host global while installed so `el.ownerDocument.defaultView === window` holds.
//
// Everything defined is recorded with the previous descriptor (never invoking Node's lazy
// getters such as `localStorage`/`navigator`) and restored by `uninstall()`.
//
// Reading the descriptors of Node's lazy undici globals we replace (FormData, MessageEvent,
// CloseEvent, ErrorEvent) loads undici (~10 ms) and is deliberate, not just needed to restore
// them: undici's classes are evaluated against the *current* global `Event`/`EventTarget`
// (`class MessageEvent extends Event` in Node's bundle). Deferred until after our Event is
// installed, the first fetch()/Response/WebSocket use in a test would make Node's MessageEvent,
// CloseEvent, ErrorEvent, WebSocket and EventSource extend @ctrl/dom's classes for the rest of the
// process. (FormData/MessageEvent/CloseEvent could be re-fetched synchronously at uninstall via
// node:http and Response#formData; ErrorEvent has no synchronous public path.) It is the largest
// fixed cost of a test file's environment setup (~9 of ~13 ms in a fresh process), so it keeps
// getting re-investigated: the measurements and every alternative ruled out so far (deferring,
// re-fetching, a startup snapshot) are in bench/README.md "Worker startup".

import { installedWindowMethods, recordHostOriginal } from "./host-originals.ts";
import { Window, windowInterfaces, HOST_DELEGATES, installedWindows } from "./Window.ts";
import { currentWindowOrNull, setCurrentWindow } from "./current.ts";
import { $globalObject, $host, $options } from "../keys.ts";
import { type CompatProfile, hiddenGlobals, installCompatMembers } from "./compat.ts";
import { hideDevtoolsConsole } from "./devtools-console.ts";
import { optInInterfaces } from "./interfaces.ts";
import { shareAccessors } from "./shared-accessors.ts";

const SELF_REFERENCES = ["window", "self", "frames", "parent", "top"];

// Methods installed bound to the window.
const METHODS = [
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "getComputedStyle",
  "matchMedia",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "requestIdleCallback",
  "cancelIdleCallback",
  "getSelection",
  "scroll",
  "scrollTo",
  "scrollBy",
  "resizeTo",
  "resizeBy",
  "moveTo",
  "moveBy",
  "alert",
  "confirm",
  "prompt",
  "print",
  "open",
  "close",
  "stop",
  "focus",
  "blur",
  "postMessage",
  "reportError",
  "captureEvents",
  "releaseEvents",
];

const HOST = new Set<string>(HOST_DELEGATES);

type WindowAttr = { key: string; descriptor: PropertyDescriptor };

function makeWindowAttrDescriptor(key: string, forwardSet: boolean): PropertyDescriptor {
  return {
    get(this: unknown) {
      const win = (this != null ? installedWindows.get(this as object) : undefined) ?? currentWindowOrNull();
      return (win as unknown as Record<string, unknown>)[key];
    },
    set: forwardSet
      ? function (this: unknown, value: unknown) {
          const win = (this != null ? installedWindows.get(this as object) : undefined) ?? currentWindowOrNull();
          (win as unknown as Record<string, unknown>)[key] = value;
        }
      : function (this: unknown, value: unknown) {
          const target = (this != null ? this : currentWindowOrNull()?.[$host]) as Record<PropertyKey, unknown>;
          Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
        },
    enumerable: true,
    configurable: true,
  };
}

let attributeEntries: WindowAttr[] | null = null;

/** Window attributes (accessors on Window.prototype that are not methods or interface objects). */
function windowAttributes(): WindowAttr[] {
  if (attributeEntries !== null) return attributeEntries;
  const interfaces = windowInterfaces();
  const skip = new Set<string>([...SELF_REFERENCES, ...METHODS, "document", "constructor"]);
  const entries: WindowAttr[] = [];
  for (
    let proto: object | null = Window.prototype;
    proto !== null && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (skip.has(key) || HOST.has(key) || key in interfaces || key.startsWith("_")) continue;
      const desc = Object.getOwnPropertyDescriptor(proto, key)!;
      if (desc.get === undefined) continue;
      skip.add(key);
      entries.push({
        key,
        descriptor: makeWindowAttrDescriptor(key, desc.set !== undefined || desc.writable === true),
      });
    }
  }
  // Plain per-window fields that are part of the Window interface (all writable data properties).
  entries.push(
    { key: "name", descriptor: makeWindowAttrDescriptor("name", true) },
    { key: "status", descriptor: makeWindowAttrDescriptor("status", true) },
    { key: "opener", descriptor: makeWindowAttrDescriptor("opener", true) },
  );
  return (attributeEntries = entries);
}

type ProfilePlan = {
  interfaces: Array<[string, PropertyDescriptor]>;
  methods: string[];
  attributes: WindowAttr[];
  hasVisualViewport: boolean;
};

const profilePlans = new Map<CompatProfile, ProfilePlan>();

function profilePlan(profile: CompatProfile): ProfilePlan {
  let plan = profilePlans.get(profile);
  if (plan !== undefined) return plan;
  const hidden = hiddenGlobals(profile);
  const interfaces = windowInterfaces();
  const optIn = optInInterfaces();
  const ifaceEntries: Array<[string, PropertyDescriptor]> = [];
  const seen = new Set<string>();
  for (const name in interfaces) {
    if (hidden.has(name) || seen.has(name)) continue;
    seen.add(name);
    ifaceEntries.push([name, { value: interfaces[name], writable: true, enumerable: false, configurable: true }]);
  }
  for (const name in optIn) {
    if (hidden.has(name) || seen.has(name)) continue;
    seen.add(name);
    ifaceEntries.push([name, { value: optIn[name], writable: true, enumerable: false, configurable: true }]);
  }
  const methods: string[] = [];
  for (const key of METHODS) {
    if (!hidden.has(key)) methods.push(key);
  }
  const attributes: WindowAttr[] = [];
  let hasVisualViewport = false;
  for (const entry of windowAttributes()) {
    if (hidden.has(entry.key)) continue;
    if (entry.key === "visualViewport") hasVisualViewport = true;
    attributes.push(entry);
  }
  plan = { interfaces: ifaceEntries, methods, attributes, hasVisualViewport };
  profilePlans.set(profile, plan);
  return plan;
}

function hasOwnSetter(window: Window, key: string): boolean {
  const d = Object.getOwnPropertyDescriptor(window, key);
  return d !== undefined && (d.set !== undefined || d.writable === true);
}

/**
 * Make `window` the host global, exposing what its compat profile allows (window/compat.ts).
 * Returns `uninstall()`, which restores every property it replaced, the shared prototypes'
 * profile-gated members and the previously current window.
 */
export function installGlobals(window: Window, target: Record<PropertyKey, unknown> = globalThis as never): () => void {
  const savedAdded: string[] = [];
  const savedReplacedKeys: string[] = [];
  const savedReplacedDescs: PropertyDescriptor[] = [];
  const previousWindow = currentWindowOrNull();
  const isGlobalThis = target === (globalThis as never);

  const define = (key: string, descriptor: PropertyDescriptor): void => {
    if (!Object.hasOwn(target, key)) {
      savedAdded.push(key);
      Object.defineProperty(target, key, descriptor);
      return;
    }
    const existing = Object.getOwnPropertyDescriptor(target, key)!;
    if (!existing.configurable) return;
    savedReplacedKeys.push(key);
    savedReplacedDescs.push(existing);
    if (isGlobalThis && "value" in existing) recordHostOriginal(key, existing.value);
    Object.defineProperty(target, key, descriptor);
  };

  const selfDesc: PropertyDescriptor = { value: target, writable: true, enumerable: true, configurable: true };
  for (let i = 0; i < SELF_REFERENCES.length; i++) define(SELF_REFERENCES[i], selfDesc);

  define("document", { value: window.document, writable: true, enumerable: true, configurable: true });

  const profile = window[$options].compat;
  const plan = profilePlan(profile);
  const ifaceEntries = plan.interfaces;
  for (let i = 0; i < ifaceEntries.length; i++) {
    const entry = ifaceEntries[i];
    define(entry[0], entry[1]);
  }
  const restoreMembers = installCompatMembers(profile, windowInterfaces());

  const w = window as unknown as Record<string, (...args: unknown[]) => unknown>;
  const methods = plan.methods;
  for (let i = 0; i < methods.length; i++) {
    const key = methods[i];
    const bound = w[key].bind(window);
    installedWindowMethods.add(bound);
    define(key, { value: bound, writable: true, enumerable: true, configurable: true });
  }

  const attributes = plan.attributes;
  for (let i = 0; i < attributes.length; i++) {
    const attr = attributes[i];
    define(attr.key, attr.descriptor);
  }
  // Opt-in own accessor (createWindow({ visualViewport: true })) was asked for explicitly.
  if (!plan.hasVisualViewport && Object.hasOwn(window, "visualViewport")) {
    define("visualViewport", makeWindowAttrDescriptor("visualViewport", hasOwnSetter(window, "visualViewport")));
  }

  // https://html.spec.whatwg.org/#dom-document-defaultview — the WindowProxy is the host global.
  const doc = window.document;
  Object.defineProperty(doc, "defaultView", { get: () => target, enumerable: true, configurable: true });

  // React's per-object accessors share one pair (shared-accessors.ts). A target that is not a
  // realm's global (a plain object) has no `Object` to wrap.
  const realmObject = target.Object as ObjectConstructor | undefined;
  const unshareAccessors = realmObject === undefined ? null : shareAccessors(realmObject);
  // React's development build skips its DevTools bookkeeping (devtools-console.ts).
  const showDevtoolsConsole = hideDevtoolsConsole(target.console as object | undefined);

  setCurrentWindow(window);
  const previousHost = window[$host];
  window[$host] = target as unknown as typeof globalThis;
  const previousGlobal = window[$globalObject];
  window[$globalObject] = target as unknown as Window;
  // Window.prototype operations called with the host global as `this` act on this window.
  const previousInstalled = installedWindows.get(target);
  installedWindows.set(target, window);

  let installed = true;
  return function uninstall(): void {
    if (!installed) return;
    installed = false;
    delete (doc as unknown as Record<string, unknown>).defaultView;
    for (let i = 0; i < savedAdded.length; i++) delete target[savedAdded[i]];
    for (let i = 0; i < savedReplacedKeys.length; i++) {
      Object.defineProperty(target, savedReplacedKeys[i], savedReplacedDescs[i]);
    }
    savedAdded.length = 0;
    savedReplacedKeys.length = 0;
    savedReplacedDescs.length = 0;
    restoreMembers();
    unshareAccessors?.();
    showDevtoolsConsole?.();
    window[$host] = previousHost;
    window[$globalObject] = previousGlobal;
    if (installedWindows.get(target) === window) {
      if (previousInstalled === undefined) installedWindows.delete(target);
      else installedWindows.set(target, previousInstalled);
    }
    if (currentWindowOrNull() === window) setCurrentWindow(previousWindow);
  };
}
