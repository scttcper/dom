// https://dom.spec.whatwg.org/#interface-event
//
// Design notes (performance):
// - Every piece of state the dispatch algorithm touches lives in one `EventState` object
//   (`event._s`). Event subclasses have different hidden classes, so reading flags straight
//   off the event would make the dispatch loop megamorphic as soon as a test mixes
//   MouseEvent/KeyboardEvent/FocusEvent/InputEvent... Reading `event._s` once and then
//   working on the monomorphic `EventState` keeps the hot loop on a single map.
// - The event path (https://dom.spec.whatwg.org/#event-path) is not an array of struct
//   objects: structs live in one module-level strided array used as a stack (see `PATH`).
//   A dispatch pushes its structs at the top and pops them when done, so nested
//   (re-entrant) dispatches stack naturally and steady-state dispatch allocates nothing.

import { clockNow } from "../window/clock.ts";
import { argumentsRequired, exposeMembers } from "../webidl-runtime.ts";
import type { EventInit } from "../webidl.ts";
import type { EventTarget } from "./EventTarget.ts";
import { toDOMString } from "../webidl-convert.ts";
import { $globalObject } from "../keys.ts";

export const NONE = 0;
export const CAPTURING_PHASE = 1;
export const AT_TARGET = 2;
export const BUBBLING_PHASE = 3;

// EventState.flags — https://dom.spec.whatwg.org/#stop-propagation-flag and following.
export const EF_STOP_PROPAGATION = 1 << 0;
export const EF_STOP_IMMEDIATE = 1 << 1;
export const EF_CANCELED = 1 << 2;
export const EF_IN_PASSIVE_LISTENER = 1 << 3;
export const EF_COMPOSED = 1 << 4;
export const EF_INITIALIZED = 1 << 5;
export const EF_DISPATCH = 1 << 6;
export const EF_TRUSTED = 1 << 7;
export const EF_BUBBLES = 1 << 8;
export const EF_CANCELABLE = 1 << 9;
/** Set on MouseEvent (and subclasses) so dispatch can detect activation events without instanceof. */
export const EF_MOUSE_EVENT = 1 << 10;
/** Set on TouchEvent so dispatch computes touch target lists. */
export const EF_TOUCH_EVENT = 1 << 11;
/** Skip native activation behavior during dispatch without marking the event canceled (user-event). */
export const EF_SKIP_ACTIVATION = 1 << 12;

/** Internal, monomorphic per-event state. Never exposed. */
export class EventState {
  declare flags: number;
  declare type: string;
  declare target: EventTarget | null;
  declare relatedTarget: EventTarget | null;
  declare currentTarget: EventTarget | null;
  declare eventPhase: number;
  /** Offset of the first path struct in `PATH`, or -1 when the path is empty. */
  declare pathStart: number;
  /** Number of structs in the path. */
  declare pathLength: number;
  /** https://dom.spec.whatwg.org/#event-touch-target-list (retargeted touch targets for the current struct). */
  declare touchTargets: EventTarget[] | null;
  declare timeStamp: number;

  constructor(type: string, flags: number) {
    this.flags = flags;
    this.type = type;
    this.target = null;
    this.relatedTarget = null;
    this.currentTarget = null;
    this.eventPhase = NONE;
    this.pathStart = -1;
    this.pathLength = 0;
    this.touchTargets = null;
    this.timeStamp = clockNow();
  }
}

// ---------------------------------------------------------------------------------------------
// The event path stack. Struct i of a path starting at `start` occupies
// PATH[start + i*STRIDE ... start + i*STRIDE + STRIDE - 1]:
//   +0 invocation target (EventTarget)
//   +1 effective target: shadow-adjusted target of this struct or the nearest preceding struct
//      that has one (what `event.target` is set to when this struct is invoked)
//   +2 relatedTarget (EventTarget | null)
//   +3 touch target list (EventTarget[] | null)
//   +4 PF_* flags
// https://dom.spec.whatwg.org/#concept-event-path-append

export const STRIDE = 5;
export const PF_IN_SHADOW_TREE = 1;
export const PF_ROOT_OF_CLOSED_TREE = 2;
export const PF_SLOT_IN_CLOSED_TREE = 4;
export const PF_HAS_SHADOW_ADJUSTED_TARGET = 8;
/**
 * The struct's item is a Window. Listeners live on the Window instance, but `currentTarget`, the
 * listener's `this`, `composedPath()` and (for a window target) `target` expose the global it is
 * installed on, so `event.target === window` holds under the test environments
 * (docs/deviations.md, Window row).
 */
export const PF_WINDOW = 16;

/** What a struct's item looks like from script: the installed global for a Window (PF_WINDOW). */
export function exposedPathItem(o: number): EventTarget {
  const item = PATH[o] as EventTarget;
  return ((PATH[o + 4] as number) & PF_WINDOW) !== 0 ? exposedWindow(item) : item;
}

/** A Window's installed global (WindowProxy), or the Window itself when not installed. */
export function exposedWindow(window: EventTarget): EventTarget {
  return (window as unknown as { [$globalObject]: EventTarget | null })[$globalObject] ?? window;
}

export const PATH: unknown[] = [];
export const pathStack = { top: 0 };

let constructing = false;
/** @internal Allows `createEvent` / internal code to construct interfaces with no public constructor. */
export function withInternalConstruct<T>(fn: () => T): T {
  const prev = constructing;
  constructing = true;
  try {
    return fn();
  } finally {
    constructing = prev;
  }
}
/** withInternalConstruct without the closure: returns the previous value to restore. */
export function setInternalConstruct(value: boolean): boolean {
  const prev = constructing;
  constructing = value;
  return prev;
}
export function isInternalConstruct(): boolean {
  return constructing;
}

/**
 * Suppress native activation behavior on an @ctrl/dom Event without marking it `defaultPrevented`
 * or monkey-patching it with `Object.defineProperty` (used by @ctrl/dom/user-event). Returns true
 * for @ctrl/dom events, false for foreign DOM events.
 */
export function suppressActivation(event: unknown): boolean {
  const s = eventStateOf(event);
  if (s === null) return false;
  s.flags |= EF_SKIP_ACTIVATION;
  return true;
}

/** @internal Sentinel dict for fast pre-validated event construction from UIEvents.ts. */
export const FAST_INIT: Record<string, unknown> = Object.freeze({});
let fastEventFlags = 0;

/** @internal Set EventState flags before calling `new Event(type, FAST_INIT)` via a subclass. */
export function setFastEventFlags(flags: number): void {
  fastEventFlags = flags;
}

/**
 * @internal The state record of an @ctrl/dom event, or null for anything else: an exact brand
 * check (the private field) without a prototype chain walk or the `_s` getter. Assigned in a
 * static block of Event, which is the only place that can see `#s`; a static method would be an
 * own property of `window.Event`, which the interface object must not gain.
 */
export let eventStateOf: (event: unknown) => EventState | null;

export class Event {
  static readonly NONE = NONE;
  static readonly CAPTURING_PHASE = CAPTURING_PHASE;
  static readonly AT_TARGET = AT_TARGET;
  static readonly BUBBLING_PHASE = BUBBLING_PHASE;
  declare readonly NONE: 0;
  declare readonly CAPTURING_PHASE: 1;
  declare readonly AT_TARGET: 2;
  declare readonly BUBBLING_PHASE: 3;

  // All internal state lives in one private field: nothing but `isTrusted` is an own
  // enumerable property, as with WebIDL/jsdom (pretty-format prints `Event {"isTrusted": false}`).
  #s: EventState;

  /**
   * https://dom.spec.whatwg.org/#dom-event-istrusted — [LegacyUnforgeable], so an own enumerable
   * property of every instance. A class field (an in-object data property) rather than the
   * accessor WebIDL prescribes: `Object.defineProperty(this, "isTrusted", accessor)` is a C++
   * runtime path costing ~50 ns, 40-60% of constructing a MouseEvent/KeyboardEvent and more than
   * happy-dom spends on the whole event (docs/deviations.md, Events). Readers see the same
   * value, `Object.keys` and pretty-format output are identical; the flag in `_s` stays the
   * source of truth for dispatch, and `setTrusted` keeps the two in step.
   */
  readonly isTrusted: boolean = false;

  /** @internal The per-event state record (non-enumerable prototype accessor). */
  get _s(): EventState {
    return this.#s;
  }

  static {
    eventStateOf = (event) => (typeof event === "object" && event !== null && #s in event ? event.#s : null);
  }

  /** https://dom.spec.whatwg.org/#dom-event-event */
  constructor(type: string, eventInitDict?: EventInit | null) {
    if (eventInitDict === FAST_INIT) {
      this.#s = new EventState(type, fastEventFlags);
      return;
    }
    if (type === undefined && arguments.length === 0) {
      throw new TypeError(`Failed to construct '${new.target.name}': 1 argument required, but only 0 present.`);
    }
    // WebIDL converts arguments in order: the type before the dictionary members.
    const typeString = typeof type === "string" ? type : toDOMString(type);
    let flags = EF_INITIALIZED;
    if (eventInitDict !== undefined && eventInitDict !== null) {
      if (typeof eventInitDict !== "object" && typeof eventInitDict !== "function") {
        throw new TypeError(
          `Failed to construct '${new.target.name}': The provided value is not of type '${new.target.name}Init'.`,
        );
      }
      if (eventInitDict.bubbles) flags |= EF_BUBBLES;
      if (eventInitDict.cancelable) flags |= EF_CANCELABLE;
      if (eventInitDict.composed) flags |= EF_COMPOSED;
    }
    this.#s = new EventState(typeString, flags);
  }

  get type(): string {
    return this.#s.type;
  }

  get target(): EventTarget | null {
    return this.#s.target;
  }

  /** https://dom.spec.whatwg.org/#dom-event-srcelement (historical alias) */
  get srcElement(): EventTarget | null {
    return this.#s.target;
  }

  get currentTarget(): EventTarget | null {
    return this.#s.currentTarget;
  }

  get eventPhase(): number {
    return this.#s.eventPhase;
  }

  get bubbles(): boolean {
    return (this.#s.flags & EF_BUBBLES) !== 0;
  }

  get cancelable(): boolean {
    return (this.#s.flags & EF_CANCELABLE) !== 0;
  }

  get composed(): boolean {
    return (this.#s.flags & EF_COMPOSED) !== 0;
  }

  /** https://dom.spec.whatwg.org/#dom-event-timestamp — ms since the time origin (performance.now()). */
  get timeStamp(): number {
    return this.#s.timeStamp;
  }

  get defaultPrevented(): boolean {
    return (this.#s.flags & EF_CANCELED) !== 0;
  }

  /** https://dom.spec.whatwg.org/#dom-event-returnvalue */
  get returnValue(): boolean {
    return (this.#s.flags & EF_CANCELED) === 0;
  }

  set returnValue(value: boolean) {
    if (!value) setCanceledFlag(this.#s);
  }

  /** https://dom.spec.whatwg.org/#dom-event-cancelbubble */
  get cancelBubble(): boolean {
    return (this.#s.flags & EF_STOP_PROPAGATION) !== 0;
  }

  set cancelBubble(value: boolean) {
    if (value) this.#s.flags |= EF_STOP_PROPAGATION;
  }

  /** https://dom.spec.whatwg.org/#dom-event-stoppropagation */
  stopPropagation(): void {
    this.#s.flags |= EF_STOP_PROPAGATION;
  }

  /** https://dom.spec.whatwg.org/#dom-event-stopimmediatepropagation */
  stopImmediatePropagation(): void {
    this.#s.flags |= EF_STOP_PROPAGATION | EF_STOP_IMMEDIATE;
  }

  /** https://dom.spec.whatwg.org/#dom-event-preventdefault */
  preventDefault(): void {
    setCanceledFlag(this.#s);
  }

  /** https://dom.spec.whatwg.org/#dom-event-composedpath */
  composedPath(): EventTarget[] {
    const s = this.#s;
    const composedPath: EventTarget[] = [];
    // Steps 2-3.
    const len = s.pathLength;
    if (len === 0 || s.pathStart < 0) return composedPath;
    const base = s.pathStart;
    // Steps 4-5.
    const currentTarget = s.currentTarget;
    if (currentTarget === null) return composedPath;
    // Steps 6-9: find the current target, tracking how deep in closed trees it is.
    let currentTargetIndex = 0;
    let currentTargetHiddenSubtreeLevel = 0;
    for (let index = len - 1; index >= 0; index--) {
      const o = base + index * STRIDE;
      const f = PATH[o + 4] as number;
      if ((f & PF_ROOT_OF_CLOSED_TREE) !== 0) currentTargetHiddenSubtreeLevel++;
      if (exposedPathItem(o) === currentTarget) {
        currentTargetIndex = index;
        break;
      }
      if ((f & PF_SLOT_IN_CLOSED_TREE) !== 0) currentTargetHiddenSubtreeLevel--;
    }
    // Steps 10-12: structs before the current target (collected reversed, then flipped).
    let currentHiddenLevel = currentTargetHiddenSubtreeLevel;
    let maxHiddenLevel = currentTargetHiddenSubtreeLevel;
    const before: EventTarget[] = [];
    for (let index = currentTargetIndex - 1; index >= 0; index--) {
      const o = base + index * STRIDE;
      const f = PATH[o + 4] as number;
      if ((f & PF_ROOT_OF_CLOSED_TREE) !== 0) currentHiddenLevel++;
      if (currentHiddenLevel <= maxHiddenLevel) before.push(exposedPathItem(o));
      if ((f & PF_SLOT_IN_CLOSED_TREE) !== 0) {
        currentHiddenLevel--;
        if (currentHiddenLevel < maxHiddenLevel) maxHiddenLevel = currentHiddenLevel;
      }
    }
    for (let i = before.length - 1; i >= 0; i--) composedPath.push(before[i]);
    composedPath.push(currentTarget);
    // Steps 13-15: structs after the current target.
    currentHiddenLevel = currentTargetHiddenSubtreeLevel;
    maxHiddenLevel = currentTargetHiddenSubtreeLevel;
    for (let index = currentTargetIndex + 1; index < len; index++) {
      const o = base + index * STRIDE;
      const f = PATH[o + 4] as number;
      if ((f & PF_SLOT_IN_CLOSED_TREE) !== 0) currentHiddenLevel++;
      if (currentHiddenLevel <= maxHiddenLevel) composedPath.push(exposedPathItem(o));
      if ((f & PF_ROOT_OF_CLOSED_TREE) !== 0) {
        currentHiddenLevel--;
        if (currentHiddenLevel < maxHiddenLevel) maxHiddenLevel = currentHiddenLevel;
      }
    }
    return composedPath;
  }

  /** https://dom.spec.whatwg.org/#dom-event-initevent */
  initEvent(type: string, bubbles = false, cancelable = false): void {
    if (type === undefined && arguments.length === 0) argumentsRequired("initEvent", "Event", 1, 0);
    if ((this.#s.flags & EF_DISPATCH) !== 0) return;
    initializeEvent(this, typeof type === "string" ? type : toDOMString(type), !!bubbles, !!cancelable);
  }
}

exposeConstants(Event);

/** https://dom.spec.whatwg.org/#set-the-canceled-flag */
export function setCanceledFlag(s: EventState): void {
  if ((s.flags & (EF_CANCELABLE | EF_IN_PASSIVE_LISTENER)) === EF_CANCELABLE) s.flags |= EF_CANCELED;
}

/** https://dom.spec.whatwg.org/#concept-event-initialize */
export function initializeEvent(event: Event, type: string, bubbles: boolean, cancelable: boolean): void {
  const s = eventStateOf(event)!;
  // Steps 1-4: set initialized; unset stop propagation, stop immediate, canceled; isTrusted false.
  let f =
    (s.flags | EF_INITIALIZED) &
    ~(EF_STOP_PROPAGATION | EF_STOP_IMMEDIATE | EF_CANCELED | EF_TRUSTED | EF_BUBBLES | EF_CANCELABLE);
  if (bubbles) f |= EF_BUBBLES;
  if (cancelable) f |= EF_CANCELABLE;
  s.flags = f;
  (event as { isTrusted: boolean }).isTrusted = false;
  // Steps 5-8.
  s.target = null;
  s.type = type;
}

/**
 * @internal Set an event's isTrusted: true for events the user agent fires, false again when
 * script dispatches one (https://dom.spec.whatwg.org/#dom-eventtarget-dispatchevent step 2).
 * The flag is what dispatch reads; the own property is what script reads.
 */
export function setTrusted(event: Event, trusted = true): void {
  const s = eventStateOf(event)!;
  if (trusted) s.flags |= EF_TRUSTED;
  else s.flags &= ~EF_TRUSTED;
  (event as { isTrusted: boolean }).isTrusted = trusted;
}

/**
 * https://webidl.spec.whatwg.org/#es-constants: constants live on the interface object AND its
 * prototype. Copies an interface's constant statics (its upper-case own properties) to the
 * prototype as read-only enumerable properties. Used by the node and range interfaces too.
 */
export function exposeConstants(ctor: { prototype: object }): void {
  for (const key of Object.getOwnPropertyNames(ctor)) {
    if (/^[A-Z_]+$/.test(key)) {
      Object.defineProperty(ctor.prototype, key, { value: (ctor as Record<string, unknown>)[key], enumerable: true });
    }
  }
}

/**
 * @@toStringTag on the prototype (https://webidl.spec.whatwg.org/#dfn-class-string): the class
 * name, so `Object.prototype.toString` gives `[object Name]`. Used by interfaces across the
 * DOM, not only events.
 */
export function setToStringTag(ctor: { prototype: object; name: string }, requiredArgs?: number): void {
  Object.defineProperty(ctor.prototype, Symbol.toStringTag, { value: ctor.name, configurable: true });
  // https://webidl.spec.whatwg.org/#es-interface-call step "length": the shortest constructor
  // argument list (`constructor(type, optional init)` → 1; TS `init?` params would count as 2).
  if (requiredArgs !== undefined) Object.defineProperty(ctor, "length", { value: requiredArgs, configurable: true });
}

setToStringTag(Event, 1);
// WebIDL: attributes and operations are enumerable prototype members.
exposeMembers(Event);
