// Event handler IDL attributes (`onclick`, `oninput`, ...).
// https://html.spec.whatwg.org/#event-handler-attributes
// https://html.spec.whatwg.org/#globaleventhandlers
// https://html.spec.whatwg.org/#windoweventhandlers
// https://html.spec.whatwg.org/#documentandelementeventhandlers
//
// Only the IDL attributes: setting `el.onclick = fn` registers one listener (the event handler
// processing algorithm) the first time and later sets just swap the stored function, so the
// listener keeps its original position among the target's listeners. Setting null removes it.
// Content attributes (`<button onclick="...">`) are never compiled (no script execution —
// docs/deviations.md).
//
// Owners call `installEventHandlers(proto, kind)` once per interface prototype:
//   HTMLElement.prototype, SVGElement.prototype (and MathMLElement) → "element"
//   HTMLBodyElement.prototype, HTMLFrameSetElement.prototype      → "body"
//   Document.prototype                                             → "document"
//   Window.prototype                                               → "window"

import type { EventTarget } from './EventTarget.ts';
import { Event, setCanceledFlag } from './Event.ts';
import { addEventListener, removeEventListener } from './listeners.ts';
import { ErrorEvent, BeforeUnloadEvent } from './events.ts';
import { isWindow } from './UIEvents.ts';
import { $impl, $window } from '../keys.ts';

import { GLOBAL_EVENT_HANDLER_EVENTS, WINDOW_EVENT_HANDLER_EVENTS } from './handler-names.ts';
export { GLOBAL_EVENT_HANDLER_EVENTS, WINDOW_EVENT_HANDLER_EVENTS } from './handler-names.ts';

/** GlobalEventHandlers members that body/frameset reflect from their Window. */
const WINDOW_REFLECTING_BODY_EVENTS: readonly string[] = ['blur', 'error', 'focus', 'load', 'resize', 'scroll'];

/** Document-only handlers (https://html.spec.whatwg.org/#the-document-object). */
const DOCUMENT_EVENTS: readonly string[] = ['readystatechange', 'visibilitychange'];

type Handler = ((...args: unknown[]) => unknown) | object;

class HandlerEntry {
  type: string;
  value: Handler;
  listener: (event: Event) => void;
  constructor(type: string, value: Handler) {
    this.type = type;
    this.value = value;
    this.listener = makeProcessingListener(this);
  }
}

/**
 * Most targets only ever receive a single IDL handler (React sets `node.onclick = noop` on
 * clickable non-interactive elements). Store a lone HandlerEntry directly and upgrade to a Map
 * on the second distinct type; deactivation removes the entry so cleared handlers retain nothing.
 */
const handlerMaps = new WeakMap<EventTarget, HandlerEntry | Map<string, HandlerEntry>>();

/** https://html.spec.whatwg.org/#the-event-handler-processing-algorithm */
function makeProcessingListener(entry: HandlerEntry): (event: Event) => void {
  return function (this: EventTarget, event: Event): void {
    const value = entry.value;
    if (typeof value !== 'function') return;
    const callback = value as (this: unknown, ...args: unknown[]) => unknown;
    const s = event._s;
    const currentTarget = s.currentTarget;
    // Step 4: special error event handling.
    if (event instanceof ErrorEvent && s.type === 'error' && isWindow(currentTarget)) {
      const ret = callback.call(currentTarget, event.message, event.filename, event.lineno, event.colno, event.error);
      if (ret === true) setCanceledFlag(s);
      return;
    }
    const ret = callback.call(currentTarget, event);
    // Step 5: process the return value.
    if (event instanceof BeforeUnloadEvent && s.type === 'beforeunload') {
      if (ret !== null && ret !== undefined) {
        setCanceledFlag(s);
        if (event.returnValue === '') event.returnValue = String(ret);
      }
    } else if (ret === false) {
      setCanceledFlag(s);
    }
  };
}

/** https://html.spec.whatwg.org/#getting-the-current-value-of-the-event-handler */
export function getEventHandler(target: EventTarget, type: string): Handler | null {
  const stored = handlerMaps.get(target);
  if (stored === undefined) return null;
  if (stored instanceof HandlerEntry) return stored.type === type ? stored.value : null;
  return stored.get(type)?.value ?? null;
}

/** https://html.spec.whatwg.org/#event-handler-idl-attributes (setter) */
export function setEventHandler(target: EventTarget, type: string, value: unknown): void {
  // [LegacyTreatNonObjectAsNull]
  const handler =
    value !== null && (typeof value === 'object' || typeof value === 'function') ? (value as Handler) : null;
  const stored = handlerMaps.get(target);
  if (handler === null) {
    // Deactivate: https://html.spec.whatwg.org/#deactivate-an-event-handler
    if (stored === undefined) return;
    if (stored instanceof HandlerEntry) {
      if (stored.type !== type) return;
      handlerMaps.delete(target);
      removeEventListener(target, type, stored.listener, false);
      return;
    }
    const entry = stored.get(type);
    if (entry === undefined) return;
    stored.delete(type);
    if (stored.size === 0) handlerMaps.delete(target);
    removeEventListener(target, type, entry.listener, false);
    return;
  }
  // Activate or replace: https://html.spec.whatwg.org/#activate-an-event-handler
  if (stored === undefined) {
    const entry = new HandlerEntry(type, handler);
    handlerMaps.set(target, entry);
    addEventListener(target, type, entry.listener, false);
    return;
  }
  if (stored instanceof HandlerEntry) {
    if (stored.type === type) {
      stored.value = handler;
      return;
    }
    const map = new Map<string, HandlerEntry>();
    map.set(stored.type, stored);
    const entry = new HandlerEntry(type, handler);
    map.set(type, entry);
    handlerMaps.set(target, map);
    addEventListener(target, type, entry.listener, false);
    return;
  }
  let entry = stored.get(type);
  if (entry !== undefined) {
    entry.value = handler;
    return;
  }
  entry = new HandlerEntry(type, handler);
  stored.set(type, entry);
  addEventListener(target, type, entry.listener, false);
}

type HandlerAccessor = { get(this: EventTarget): unknown; set(this: EventTarget, value: unknown): void };

/** Accessors without target resolution, shared by every prototype that installs `type`. */
const directAccessors = new Map<string, HandlerAccessor>();

function handlerAccessor(type: string, resolve: ((self: EventTarget) => EventTarget | null) | null): HandlerAccessor {
  if (resolve === null) {
    let a = directAccessors.get(type);
    if (a === undefined) {
      a = {
        get(this: EventTarget) {
          return getEventHandler(this, type);
        },
        set(this: EventTarget, value: unknown) {
          setEventHandler(this, type, value);
        },
      };
      directAccessors.set(type, a);
    }
    return a;
  }
  return {
    get(this: EventTarget) {
      const target = resolve(this);
      return target === null ? null : getEventHandler(target, type);
    },
    set(this: EventTarget, value: unknown) {
      const target = resolve(this);
      if (target !== null) setEventHandler(target, type, value);
    },
  };
}

/**
 * Handlers whose event handler event type differs from the name after "on": the legacy prefixed
 * animation/transition handlers listen for the camel-cased types
 * (https://html.spec.whatwg.org/#event-handlers-on-elements,-document-objects,-and-window-objects).
 */
const HANDLER_EVENT_TYPES: Readonly<Record<string, string>> = {
  webkitanimationend: 'webkitAnimationEnd',
  webkitanimationiteration: 'webkitAnimationIteration',
  webkitanimationstart: 'webkitAnimationStart',
  webkittransitionend: 'webkitTransitionEnd',
};

function addHandler(
  descriptors: PropertyDescriptorMap,
  name: string,
  resolve: ((self: EventTarget) => EventTarget | null) | null,
): void {
  const { get, set } = handlerAccessor(HANDLER_EVENT_TYPES[name] ?? name, resolve);
  descriptors['on' + name] = { configurable: true, enumerable: true, get, set };
}

/** https://html.spec.whatwg.org/#determining-the-target-of-an-event-handler (body/frameset → Window). */
function bodyWindow(self: EventTarget): EventTarget | null {
  const impl = (self as unknown as { [$impl]?: { doc: { [$window]: EventTarget | null } } })[$impl];
  return impl === undefined ? null : impl.doc[$window];
}

export type EventHandlersKind = 'element' | 'body' | 'document' | 'window';

let globalDescriptors: PropertyDescriptorMap | null = null;
let bodyDescriptors: PropertyDescriptorMap | null = null;

/** Install the `on*` IDL attributes for an interface prototype (see the header comment). */
export function installEventHandlers(proto: object, kind: EventHandlersKind): void {
  // One defineProperties call per prototype (startup: about half the cost of one call per name),
  // reusing the descriptor maps across prototypes that share the same handler set.
  if (kind === 'body') {
    if (bodyDescriptors === null) {
      bodyDescriptors = {};
      for (const type of WINDOW_REFLECTING_BODY_EVENTS) addHandler(bodyDescriptors, type, bodyWindow);
      for (const type of WINDOW_EVENT_HANDLER_EVENTS) addHandler(bodyDescriptors, type, bodyWindow);
    }
    Object.defineProperties(proto, bodyDescriptors);
    return;
  }
  if (globalDescriptors === null) {
    globalDescriptors = {};
    for (const type of GLOBAL_EVENT_HANDLER_EVENTS) addHandler(globalDescriptors, type, null);
  }
  if (kind === 'element') {
    Object.defineProperties(proto, globalDescriptors);
    return;
  }
  const descriptors: PropertyDescriptorMap = { ...globalDescriptors };
  if (kind === 'window') for (const type of WINDOW_EVENT_HANDLER_EVENTS) addHandler(descriptors, type, null);
  else if (kind === 'document') for (const type of DOCUMENT_EVENTS) addHandler(descriptors, type, null);
  Object.defineProperties(proto, descriptors);
}

/** Install plain `on<type>` attributes (no target resolution), e.g. XMLHttpRequestEventTarget's and FileReader's. */
export function defineEventHandlers(proto: object, types: readonly string[]): void {
  const descriptors: PropertyDescriptorMap = {};
  for (const type of types) addHandler(descriptors, type, null);
  Object.defineProperties(proto, descriptors);
}
