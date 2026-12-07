// UI Events and friends.
// https://w3c.github.io/uievents/ (UIEvent, FocusEvent, MouseEvent, WheelEvent, InputEvent,
//   KeyboardEvent, CompositionEvent, TextEvent, legacy members)
// https://drafts.csswg.org/cssom-view/#extensions-to-the-mouseevent-interface (pageX/offsetX/x/y)
// https://w3c.github.io/pointerlock/#extensions-to-the-mouseevent-interface (movementX/Y)
// https://w3c.github.io/pointerevents/#pointerevent-interface
// https://w3c.github.io/touch-events/ (Touch, TouchList, TouchEvent)
// https://html.spec.whatwg.org/#the-dragevent-interface
// https://w3c.github.io/clipboard-apis/#clipboard-event-interfaces
//
// Fields are plain `_`-prefixed data properties initialized in constructors (stable shapes);
// the IDL attributes are prototype getters, so assigning to e.g. `event.clientX` fails like
// it does in browsers and `Object.defineProperty(event, ...)` (Testing Library) still works.
// No layout: pageX/offsetX mirror clientX like jsdom (docs/deviations.md).

import { argumentsRequired, exposeMembers } from "../webidl-runtime.ts";
import {
  EF_BUBBLES,
  EF_CANCELABLE,
  EF_COMPOSED,
  EF_DISPATCH,
  EF_INITIALIZED,
  EF_MOUSE_EVENT,
  EF_TOUCH_EVENT,
  Event,
  FAST_INIT,
  exposeConstants,
  initializeEvent,
  isInternalConstruct,
  setFastEventFlags,
  setToStringTag,
  withInternalConstruct as withConstruct,
} from "./Event.ts";
import type { EventTarget } from "./EventTarget.ts";
import type { EventInit } from "../webidl.ts";
import type { Window } from "../window/Window.ts";
import type { DataTransfer } from "./DataTransfer.ts";
import { toDOMString, toDouble, toFloat, toLong, toShort, toUnsignedLong, toUnsignedShort } from "../webidl-convert.ts";
import { $window } from "../keys.ts";

type Dict = Record<string, unknown>;

/**
 * The interface a message names: a constructor (`new.target`) whose `name` is read only when an
 * error is actually thrown. `Function.prototype.name` is a native accessor (~8 ns a read), and
 * the subclass constructors used to read it several times per event to pass names down.
 */
type Iface = string | { readonly name: string };

const ifaceName = (iface: Iface): string => (typeof iface === "string" ? iface : iface.name);

export function requireArgs(given: number, needed: number, iface: Iface): void {
  if (given < needed) {
    throw new TypeError(
      `Failed to construct '${ifaceName(iface)}': ${needed} argument${needed > 1 ? "s" : ""} required, but only ${given} present.`,
    );
  }
}

function dict(v: unknown, iface: string): Dict | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" && typeof v !== "function") {
    throw new TypeError(`Failed to construct '${iface}': The provided value is not of type '${iface}Init'.`);
  }
  return v as Dict;
}

/** Window detection without importing the Window class (avoids an import cycle). */
export function isWindow(v: unknown): v is Window {
  if (v === null || typeof v !== "object") return false;
  const w = v as { document?: { [$window]?: unknown }; window?: unknown };
  return w.window === v || (w.document != null && w.document[$window] === v);
}

function viewMember(v: unknown, iface: Iface): Window | null {
  if (v === undefined || v === null) return null;
  if (!isWindow(v)) {
    throw new TypeError(`Failed to construct '${ifaceName(iface)}': member view is not of type Window.`);
  }
  return v;
}

function targetMember(v: unknown): EventTarget | null {
  // Lenient: any object (jsdom validates EventTarget; tests occasionally pass plain objects).
  return v === undefined || v === null ? null : (v as EventTarget);
}

// The constructors read each member with a named load (`d.key`), so every read site keeps an
// inline cache for the few dictionary shapes it sees; a shared `d[k]` was one megamorphic keyed
// load for every member of every event interface. A missing dictionary reads as NO_INIT: an
// ordinary (fast-mode) empty object, so a missing member is a cached prototype-chain miss like
// it is on a caller's dictionary; a null-prototype object is in dictionary mode and costs a hash
// lookup per member (~3.5 ns instead of ~0.3 ns, times 40 members for a PointerEvent).
//
// Members are read in WebIDL dictionary conversion order (https://webidl.spec.whatwg.org/#es-dictionary):
// the base dictionary's members first (Event's constructor reads EventInit), then each derived
// dictionary's members in lexicographic order, as jsdom's generated converters do. Getters on an
// init dictionary observe the order, so the subclass tests pin it against jsdom.
const NO_INIT: Dict = Object.freeze({});

const str = (v: unknown, def: string): string => (v === undefined ? def : typeof v === "string" ? v : toDOMString(v));
const long = (v: unknown, def = 0): number => (v === undefined ? def : typeof v === "number" ? v | 0 : toLong(v));
const ulong = (v: unknown): number => (v === undefined ? 0 : typeof v === "number" ? v >>> 0 : toUnsignedLong(v));
// Messages are built only when a value fails to convert.
const double = (v: unknown, k: string, iface: Iface, def = 0): number => {
  if (v === undefined) return def;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return toDouble(v, `Failed to construct '${ifaceName(iface)}': member ${k}`);
};
const float = (v: unknown, k: string, iface: Iface, def = 0): number => {
  if (v === undefined) return def;
  if (typeof v === "number") {
    const f = Math.fround(v);
    if (Number.isFinite(f)) return f;
  }
  return toFloat(v, `Failed to construct '${ifaceName(iface)}': member ${k}`);
};

// --- modifier keys ----------------------------------------------------------------------
// https://w3c.github.io/uievents/#dom-eventmodifierinit-modifieraltgraph etc.

export const M_CTRL = 1 << 0;
export const M_SHIFT = 1 << 1;
export const M_ALT = 1 << 2;
export const M_META = 1 << 3;
export const M_ALT_GRAPH = 1 << 4;
export const M_CAPS_LOCK = 1 << 5;
export const M_FN = 1 << 6;
export const M_FN_LOCK = 1 << 7;
export const M_HYPER = 1 << 8;
export const M_NUM_LOCK = 1 << 9;
export const M_SCROLL_LOCK = 1 << 10;
export const M_SUPER = 1 << 11;
export const M_SYMBOL = 1 << 12;
export const M_SYMBOL_LOCK = 1 << 13;

/** EventModifierInit's members, read in lexicographic (WebIDL dictionary) order. */
function modifiers(d: Dict): number {
  let m = 0;
  if (d.altKey) m |= M_ALT;
  if (d.ctrlKey) m |= M_CTRL;
  if (d.metaKey) m |= M_META;
  if (d.modifierAltGraph) m |= M_ALT_GRAPH;
  if (d.modifierCapsLock) m |= M_CAPS_LOCK;
  if (d.modifierFn) m |= M_FN;
  if (d.modifierFnLock) m |= M_FN_LOCK;
  if (d.modifierHyper) m |= M_HYPER;
  if (d.modifierNumLock) m |= M_NUM_LOCK;
  if (d.modifierScrollLock) m |= M_SCROLL_LOCK;
  if (d.modifierSuper) m |= M_SUPER;
  if (d.modifierSymbol) m |= M_SYMBOL;
  if (d.modifierSymbolLock) m |= M_SYMBOL_LOCK;
  if (d.shiftKey) m |= M_SHIFT;
  return m;
}

/** https://w3c.github.io/uievents/#dom-mouseevent-getmodifierstate */
function modifierState(mods: number, key: string): boolean {
  let bit: number;
  switch (key) {
    case "Control":
      bit = M_CTRL;
      break;
    case "Shift":
      bit = M_SHIFT;
      break;
    case "Alt":
      bit = M_ALT;
      break;
    case "Meta":
      bit = M_META;
      break;
    case "AltGraph":
      bit = M_ALT_GRAPH;
      break;
    case "CapsLock":
      bit = M_CAPS_LOCK;
      break;
    case "Fn":
      bit = M_FN;
      break;
    case "FnLock":
      bit = M_FN_LOCK;
      break;
    case "Hyper":
      bit = M_HYPER;
      break;
    case "NumLock":
      bit = M_NUM_LOCK;
      break;
    case "ScrollLock":
      bit = M_SCROLL_LOCK;
      break;
    case "Super":
      bit = M_SUPER;
      break;
    case "Symbol":
      bit = M_SYMBOL;
      break;
    case "SymbolLock":
      bit = M_SYMBOL_LOCK;
      break;
    default:
      return false;
  }
  return (mods & bit) !== 0;
}

function legacyMods(ctrlKey: unknown, altKey: unknown, shiftKey: unknown, metaKey: unknown, keep: number): number {
  let m = keep & ~(M_CTRL | M_ALT | M_SHIFT | M_META);
  if (ctrlKey) m |= M_CTRL;
  if (altKey) m |= M_ALT;
  if (shiftKey) m |= M_SHIFT;
  if (metaKey) m |= M_META;
  return m;
}

// Scratch scalars for FAST_INIT construction (pre-validated by createFast*Event below).
const HALF_PI = Math.PI / 2;
let fDetail = 0;
let fMods = 0;
let fButton = 0;
let fButtons = 0;
let fPointerId = 0;
let fPressure = 0;
let fPointerType = "";
let fIsPrimary = false;
let fKey = "";
let fCode = "";
let fLocation = 0;
let fRepeat = false;
let fCharCode = 0;
let fKeyCode = 0;
let fData: string | null = null;
let fInputType = "";

// --- UIEvent --------------------------------------------------------------------------------

export interface UIEventInit extends EventInit {
  view?: Window | null;
  detail?: number;
  which?: number;
}

/** https://w3c.github.io/uievents/#interface-uievent */
export class UIEvent extends Event {
  #view: Window | null;
  #detail: number;
  #which: number;

  constructor(type: string, eventInitDict?: UIEventInit | null) {
    if (eventInitDict === FAST_INIT) {
      super(type, FAST_INIT);
      this.#detail = fDetail;
      this.#view = null;
      this.#which = 0;
      return;
    }
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    // Event's constructor converts `type` and validates the dictionary, with new.target's name in
    // its messages, so the subclasses only read their own members (in dictionary order) after it.
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    this.#detail = long(d.detail);
    this.#view = viewMember(d.view, new.target);
    this.#which = ulong(d.which);
  }

  get view(): Window | null {
    return this.#view;
  }

  get detail(): number {
    return this.#detail;
  }

  /** https://w3c.github.io/uievents/#dom-uievent-which (init value, like jsdom). */
  get which(): number {
    return this.#which;
  }

  /** https://w3c.github.io/uievents/#dom-uievent-inituievent */
  initUIEvent(type: string, bubbles = false, cancelable = false, view: Window | null = null, detail = 0): void {
    if (arguments.length === 0) argumentsRequired("initUIEvent", "UIEvent", 1, 0);
    if (view !== null && view !== undefined && !isWindow(view)) {
      throw new TypeError(
        `Failed to execute 'initUIEvent' on '${this.constructor.name}': parameter 4 is not of type 'Window'.`,
      );
    }
    if ((this._s.flags & EF_DISPATCH) !== 0) return;
    initializeEvent(this, toDOMString(type), !!bubbles, !!cancelable);
    this.#view = view ?? null;
    this.#detail = toLong(detail);
  }
}
setToStringTag(UIEvent, 1);

// --- FocusEvent -----------------------------------------------------------------------------

export interface FocusEventInit extends UIEventInit {
  relatedTarget?: EventTarget | null;
}

/** https://w3c.github.io/uievents/#interface-focusevent */
export class FocusEvent extends UIEvent {
  constructor(type: string, eventInitDict?: FocusEventInit | null) {
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    super(type, eventInitDict);
    this._s.relatedTarget = targetMember(eventInitDict?.relatedTarget);
  }

  get relatedTarget(): EventTarget | null {
    return this._s.relatedTarget;
  }
}
setToStringTag(FocusEvent, 1);

// --- MouseEvent -----------------------------------------------------------------------------

export interface EventModifierInit extends UIEventInit {
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  modifierAltGraph?: boolean;
  modifierCapsLock?: boolean;
  modifierFn?: boolean;
  modifierFnLock?: boolean;
  modifierHyper?: boolean;
  modifierNumLock?: boolean;
  modifierScrollLock?: boolean;
  modifierSuper?: boolean;
  modifierSymbol?: boolean;
  modifierSymbolLock?: boolean;
}

export interface MouseEventInit extends EventModifierInit {
  screenX?: number;
  screenY?: number;
  clientX?: number;
  clientY?: number;
  button?: number;
  buttons?: number;
  relatedTarget?: EventTarget | null;
  movementX?: number;
  movementY?: number;
}

/** https://w3c.github.io/uievents/#interface-mouseevent */
export class MouseEvent extends UIEvent {
  #screenX: number;
  #screenY: number;
  #clientX: number;
  #clientY: number;
  #mods: number;
  #button: number;
  #buttons: number;
  #movementX: number;
  #movementY: number;

  constructor(type: string, eventInitDict?: MouseEventInit | null) {
    if (eventInitDict === FAST_INIT) {
      super(type, FAST_INIT);
      this.#mods = fMods;
      this.#button = fButton;
      this.#buttons = fButtons;
      this.#clientX = 0;
      this.#clientY = 0;
      this.#movementX = 0;
      this.#movementY = 0;
      this.#screenX = 0;
      this.#screenY = 0;
      return;
    }
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    const iface = new.target;
    // EventModifierInit's members, then MouseEventInit's.
    this.#mods = modifiers(d);
    const button = d.button;
    this.#button = button === undefined ? 0 : typeof button === "number" ? (button << 16) >> 16 : toShort(button);
    const buttons = d.buttons;
    this.#buttons =
      buttons === undefined ? 0 : typeof buttons === "number" ? buttons & 0xffff : toUnsignedShort(buttons);
    this.#clientX = double(d.clientX, "clientX", iface);
    this.#clientY = double(d.clientY, "clientY", iface);
    this.#movementX = double(d.movementX, "movementX", iface);
    this.#movementY = double(d.movementY, "movementY", iface);
    const s = this._s;
    s.relatedTarget = targetMember(d.relatedTarget);
    this.#screenX = double(d.screenX, "screenX", iface);
    this.#screenY = double(d.screenY, "screenY", iface);
    s.flags |= EF_MOUSE_EVENT;
  }

  get screenX(): number {
    return this.#screenX;
  }
  get screenY(): number {
    return this.#screenY;
  }
  get clientX(): number {
    return this.#clientX;
  }
  get clientY(): number {
    return this.#clientY;
  }
  /** https://drafts.csswg.org/cssom-view/#dom-mouseevent-x */
  get x(): number {
    return this.#clientX;
  }
  get y(): number {
    return this.#clientY;
  }
  /** https://drafts.csswg.org/cssom-view/#dom-mouseevent-pagex (no scrolling: = clientX). */
  get pageX(): number {
    return this.#clientX;
  }
  get pageY(): number {
    return this.#clientY;
  }
  /** https://drafts.csswg.org/cssom-view/#dom-mouseevent-offsetx (no layout: = pageX, like jsdom). */
  get offsetX(): number {
    return this.#clientX;
  }
  get offsetY(): number {
    return this.#clientY;
  }
  get movementX(): number {
    return this.#movementX;
  }
  get movementY(): number {
    return this.#movementY;
  }
  get ctrlKey(): boolean {
    return (this.#mods & M_CTRL) !== 0;
  }
  get shiftKey(): boolean {
    return (this.#mods & M_SHIFT) !== 0;
  }
  get altKey(): boolean {
    return (this.#mods & M_ALT) !== 0;
  }
  get metaKey(): boolean {
    return (this.#mods & M_META) !== 0;
  }
  get button(): number {
    return this.#button;
  }
  get buttons(): number {
    return this.#buttons;
  }
  get relatedTarget(): EventTarget | null {
    return this._s.relatedTarget;
  }

  getModifierState(keyArg: string): boolean {
    return modifierState(this.#mods, toDOMString(keyArg));
  }

  /** https://w3c.github.io/uievents/#dom-mouseevent-initmouseevent */
  initMouseEvent(
    type: string,
    bubbles = false,
    cancelable = false,
    view: Window | null = null,
    detail = 0,
    screenX = 0,
    screenY = 0,
    clientX = 0,
    clientY = 0,
    ctrlKey = false,
    altKey = false,
    shiftKey = false,
    metaKey = false,
    button = 0,
    relatedTarget: EventTarget | null = null,
  ): void {
    if (arguments.length === 0) argumentsRequired("initMouseEvent", "MouseEvent", 1, 0);
    if ((this._s.flags & EF_DISPATCH) !== 0) return;
    this.initUIEvent(type, bubbles, cancelable, view, detail);
    this.#screenX = toLong(screenX);
    this.#screenY = toLong(screenY);
    this.#clientX = toLong(clientX);
    this.#clientY = toLong(clientY);
    this.#mods = legacyMods(ctrlKey, altKey, shiftKey, metaKey, this.#mods);
    this.#button = toShort(button);
    this._s.relatedTarget = targetMember(relatedTarget);
  }
}
setToStringTag(MouseEvent, 1);

// --- PointerEvent ---------------------------------------------------------------------------

export interface PointerEventInit extends MouseEventInit {
  pointerId?: number;
  width?: number;
  height?: number;
  pressure?: number;
  tangentialPressure?: number;
  tiltX?: number;
  tiltY?: number;
  twist?: number;
  altitudeAngle?: number;
  azimuthAngle?: number;
  pointerType?: string;
  isPrimary?: boolean;
  persistentDeviceId?: number;
  coalescedEvents?: PointerEvent[];
  predictedEvents?: PointerEvent[];
}

const RAD_TO_DEG = 180 / Math.PI;

/** Shared by every event constructed without coalesced/predicted events; the getters copy. */
const NO_EVENTS = Object.freeze([]) as unknown as PointerEvent[];

/** https://w3c.github.io/pointerevents/#converting-between-tiltx-tilty-and-altitudeangle-azimuthangle */
function spherical2tilt(altitudeAngle: number, azimuthAngle: number): [number, number] {
  let tiltXrad = 0;
  let tiltYrad = 0;
  const PI = Math.PI;
  if (altitudeAngle === 0) {
    if (azimuthAngle === 0 || azimuthAngle === 2 * PI) tiltXrad = PI / 2;
    if (azimuthAngle === PI / 2) tiltYrad = PI / 2;
    if (azimuthAngle === PI) tiltXrad = -PI / 2;
    if (azimuthAngle === (3 * PI) / 2) tiltYrad = -PI / 2;
    if (azimuthAngle > 0 && azimuthAngle < PI / 2) {
      tiltXrad = PI / 2;
      tiltYrad = PI / 2;
    }
    if (azimuthAngle > PI / 2 && azimuthAngle < PI) {
      tiltXrad = -PI / 2;
      tiltYrad = PI / 2;
    }
    if (azimuthAngle > PI && azimuthAngle < (3 * PI) / 2) {
      tiltXrad = -PI / 2;
      tiltYrad = -PI / 2;
    }
    if (azimuthAngle > (3 * PI) / 2 && azimuthAngle < 2 * PI) {
      tiltXrad = PI / 2;
      tiltYrad = -PI / 2;
    }
  } else {
    const tanAlt = Math.tan(altitudeAngle);
    tiltXrad = Math.atan(Math.cos(azimuthAngle) / tanAlt);
    tiltYrad = Math.atan(Math.sin(azimuthAngle) / tanAlt);
  }
  return [Math.round(tiltXrad * RAD_TO_DEG), Math.round(tiltYrad * RAD_TO_DEG)];
}

function tilt2spherical(tiltX: number, tiltY: number): [number, number] {
  const tiltXrad = tiltX / RAD_TO_DEG;
  const tiltYrad = tiltY / RAD_TO_DEG;
  let azimuthAngle = 0;
  if (tiltX === 0) {
    if (tiltY > 0) azimuthAngle = Math.PI / 2;
    else if (tiltY < 0) azimuthAngle = (3 * Math.PI) / 2;
  } else if (tiltY === 0) {
    if (tiltX < 0) azimuthAngle = Math.PI;
  } else if (Math.abs(tiltX) === 90 || Math.abs(tiltY) === 90) {
    azimuthAngle = 0;
  } else {
    azimuthAngle = Math.atan2(Math.tan(tiltYrad), Math.tan(tiltXrad));
    if (azimuthAngle < 0) azimuthAngle += 2 * Math.PI;
  }
  let altitudeAngle: number;
  if (Math.abs(tiltX) === 90 || Math.abs(tiltY) === 90) altitudeAngle = 0;
  else if (tiltX === 0) altitudeAngle = Math.PI / 2 - Math.abs(tiltYrad);
  else if (tiltY === 0) altitudeAngle = Math.PI / 2 - Math.abs(tiltXrad);
  else altitudeAngle = Math.atan(1 / Math.sqrt(Math.tan(tiltXrad) ** 2 + Math.tan(tiltYrad) ** 2));
  return [altitudeAngle, azimuthAngle];
}

/** https://w3c.github.io/pointerevents/#pointerevent-interface */
export class PointerEvent extends MouseEvent {
  #pointerId: number;
  #width: number;
  #height: number;
  #pressure: number;
  #tangentialPressure: number;
  #tiltX: number;
  #tiltY: number;
  #twist: number;
  #altitudeAngle: number;
  #azimuthAngle: number;
  #pointerType: string;
  #isPrimary: boolean;
  #persistentDeviceId: number;
  #coalesced: PointerEvent[];
  #predicted: PointerEvent[];

  constructor(type: string, eventInitDict?: PointerEventInit | null) {
    if (eventInitDict === FAST_INIT) {
      super(type, FAST_INIT);
      this.#coalesced = NO_EVENTS;
      this.#predicted = NO_EVENTS;
      this.#height = 1;
      this.#width = 1;
      this.#isPrimary = fIsPrimary;
      this.#persistentDeviceId = 0;
      this.#pointerId = fPointerId;
      this.#pointerType = fPointerType;
      this.#pressure = fPressure;
      this.#tangentialPressure = 0;
      this.#tiltX = 0;
      this.#tiltY = 0;
      this.#twist = 0;
      this.#altitudeAngle = HALF_PI;
      this.#azimuthAngle = 0;
      return;
    }
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    const iface = new.target;
    // PointerEventInit's members in lexicographic order.
    const altitudeInit = d.altitudeAngle;
    let altitude = double(altitudeInit, "altitudeAngle", iface, Math.PI / 2);
    const azimuthInit = d.azimuthAngle;
    let azimuth = double(azimuthInit, "azimuthAngle", iface, 0);
    const coalesced = d.coalescedEvents;
    this.#coalesced = coalesced == null ? NO_EVENTS : Array.from(coalesced as Iterable<PointerEvent>);
    this.#height = double(d.height, "height", iface, 1);
    this.#isPrimary = !!d.isPrimary;
    this.#persistentDeviceId = long(d.persistentDeviceId);
    this.#pointerId = long(d.pointerId);
    this.#pointerType = str(d.pointerType, "");
    const predicted = d.predictedEvents;
    this.#predicted = predicted == null ? NO_EVENTS : Array.from(predicted as Iterable<PointerEvent>);
    this.#pressure = float(d.pressure, "pressure", iface);
    this.#tangentialPressure = float(d.tangentialPressure, "tangentialPressure", iface);
    const tiltXInit = d.tiltX;
    let tiltX = long(tiltXInit);
    const tiltYInit = d.tiltY;
    let tiltY = long(tiltYInit);
    this.#twist = long(d.twist);
    this.#width = double(d.width, "width", iface, 1);
    // https://w3c.github.io/pointerevents/#dom-pointerevent-constructor: when only one of the
    // tilt pair and the angle pair is given, the other is derived from it.
    const hasTilt = tiltXInit !== undefined || tiltYInit !== undefined;
    const hasAngles = altitudeInit !== undefined || azimuthInit !== undefined;
    if (hasTilt && !hasAngles) [altitude, azimuth] = tilt2spherical(tiltX, tiltY);
    else if (hasAngles && !hasTilt) [tiltX, tiltY] = spherical2tilt(altitude, azimuth);
    this.#tiltX = tiltX;
    this.#tiltY = tiltY;
    this.#altitudeAngle = altitude;
    this.#azimuthAngle = azimuth;
  }

  get pointerId(): number {
    return this.#pointerId;
  }
  get width(): number {
    return this.#width;
  }
  get height(): number {
    return this.#height;
  }
  get pressure(): number {
    return this.#pressure;
  }
  get tangentialPressure(): number {
    return this.#tangentialPressure;
  }
  get tiltX(): number {
    return this.#tiltX;
  }
  get tiltY(): number {
    return this.#tiltY;
  }
  get twist(): number {
    return this.#twist;
  }
  get altitudeAngle(): number {
    return this.#altitudeAngle;
  }
  get azimuthAngle(): number {
    return this.#azimuthAngle;
  }
  get pointerType(): string {
    return this.#pointerType;
  }
  get isPrimary(): boolean {
    return this.#isPrimary;
  }
  get persistentDeviceId(): number {
    return this.#persistentDeviceId;
  }

  /** https://w3c.github.io/pointerevents/#dom-pointerevent-getcoalescedevents */
  getCoalescedEvents(): PointerEvent[] {
    return this.#coalesced.slice();
  }

  /** https://w3c.github.io/pointerevents/#dom-pointerevent-getpredictedevents */
  getPredictedEvents(): PointerEvent[] {
    return this.#predicted.slice();
  }
}
setToStringTag(PointerEvent, 1);

// --- WheelEvent -----------------------------------------------------------------------------

export interface WheelEventInit extends MouseEventInit {
  deltaX?: number;
  deltaY?: number;
  deltaZ?: number;
  deltaMode?: number;
}

/** https://w3c.github.io/uievents/#interface-wheelevent */
export class WheelEvent extends MouseEvent {
  static readonly DOM_DELTA_PIXEL = 0;
  static readonly DOM_DELTA_LINE = 1;
  static readonly DOM_DELTA_PAGE = 2;
  #deltaX: number;
  #deltaY: number;
  #deltaZ: number;
  #deltaMode: number;

  constructor(type: string, eventInitDict?: WheelEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    const iface = new.target;
    this.#deltaMode = ulong(d.deltaMode);
    this.#deltaX = double(d.deltaX, "deltaX", iface);
    this.#deltaY = double(d.deltaY, "deltaY", iface);
    this.#deltaZ = double(d.deltaZ, "deltaZ", iface);
  }

  get deltaX(): number {
    return this.#deltaX;
  }
  get deltaY(): number {
    return this.#deltaY;
  }
  get deltaZ(): number {
    return this.#deltaZ;
  }
  get deltaMode(): number {
    return this.#deltaMode;
  }
}
setToStringTag(WheelEvent, 1);
exposeConstants(WheelEvent);

// --- DragEvent ------------------------------------------------------------------------------

export interface DragEventInit extends MouseEventInit {
  dataTransfer?: DataTransfer | null;
}

/** https://html.spec.whatwg.org/#the-dragevent-interface */
export class DragEvent extends MouseEvent {
  #dataTransfer: DataTransfer | null;

  constructor(type: string, eventInitDict?: DragEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, eventInitDict);
    // Lenient (no DataTransfer type check): Testing Library passes plain objects here.
    this.#dataTransfer = (eventInitDict?.dataTransfer ?? null) as DataTransfer | null;
  }

  get dataTransfer(): DataTransfer | null {
    return this.#dataTransfer;
  }
}
setToStringTag(DragEvent, 1);

// --- KeyboardEvent --------------------------------------------------------------------------

export interface KeyboardEventInit extends EventModifierInit {
  key?: string;
  code?: string;
  location?: number;
  repeat?: boolean;
  isComposing?: boolean;
  charCode?: number;
  keyCode?: number;
}

/** https://w3c.github.io/uievents/#interface-keyboardevent */
export class KeyboardEvent extends UIEvent {
  static readonly DOM_KEY_LOCATION_STANDARD = 0;
  static readonly DOM_KEY_LOCATION_LEFT = 1;
  static readonly DOM_KEY_LOCATION_RIGHT = 2;
  static readonly DOM_KEY_LOCATION_NUMPAD = 3;
  #key: string;
  #code: string;
  #location: number;
  #mods: number;
  #repeat: boolean;
  #isComposing: boolean;
  #charCode: number;
  #keyCode: number;

  constructor(type: string, eventInitDict?: KeyboardEventInit | null) {
    if (eventInitDict === FAST_INIT) {
      super(type, FAST_INIT);
      this.#mods = fMods;
      this.#charCode = fCharCode;
      this.#code = fCode;
      this.#isComposing = false;
      this.#key = fKey;
      this.#keyCode = fKeyCode;
      this.#location = fLocation;
      this.#repeat = fRepeat;
      return;
    }
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    // EventModifierInit's members, then KeyboardEventInit's.
    this.#mods = modifiers(d);
    this.#charCode = ulong(d.charCode);
    this.#code = str(d.code, "");
    this.#isComposing = !!d.isComposing;
    this.#key = str(d.key, "");
    this.#keyCode = ulong(d.keyCode);
    this.#location = ulong(d.location);
    this.#repeat = !!d.repeat;
  }

  get key(): string {
    return this.#key;
  }
  get code(): string {
    return this.#code;
  }
  get location(): number {
    return this.#location;
  }
  get ctrlKey(): boolean {
    return (this.#mods & M_CTRL) !== 0;
  }
  get shiftKey(): boolean {
    return (this.#mods & M_SHIFT) !== 0;
  }
  get altKey(): boolean {
    return (this.#mods & M_ALT) !== 0;
  }
  get metaKey(): boolean {
    return (this.#mods & M_META) !== 0;
  }
  get repeat(): boolean {
    return this.#repeat;
  }
  get isComposing(): boolean {
    return this.#isComposing;
  }
  /** https://w3c.github.io/uievents/#dom-keyboardevent-charcode (legacy; init value). */
  get charCode(): number {
    return this.#charCode;
  }
  /** https://w3c.github.io/uievents/#dom-keyboardevent-keycode (legacy; init value). */
  get keyCode(): number {
    return this.#keyCode;
  }

  getModifierState(keyArg: string): boolean {
    return modifierState(this.#mods, toDOMString(keyArg));
  }

  /** https://w3c.github.io/uievents/#dom-keyboardevent-initkeyboardevent */
  initKeyboardEvent(
    type: string,
    bubbles = false,
    cancelable = false,
    view: Window | null = null,
    key = "",
    location = 0,
    ctrlKey = false,
    altKey = false,
    shiftKey = false,
    metaKey = false,
  ): void {
    if (arguments.length === 0) argumentsRequired("initKeyboardEvent", "KeyboardEvent", 1, 0);
    if ((this._s.flags & EF_DISPATCH) !== 0) return;
    this.initUIEvent(type, bubbles, cancelable, view, 0);
    this.#key = toDOMString(key);
    this.#location = toUnsignedLong(location);
    this.#mods = legacyMods(ctrlKey, altKey, shiftKey, metaKey, this.#mods);
  }
}
setToStringTag(KeyboardEvent, 1);
exposeConstants(KeyboardEvent);

// --- InputEvent -----------------------------------------------------------------------------

export interface InputEventInit extends UIEventInit {
  data?: string | null;
  isComposing?: boolean;
  inputType?: string;
  dataTransfer?: DataTransfer | null;
}

/**
 * https://w3c.github.io/uievents/#interface-inputevent + https://w3c.github.io/input-events/
 * No `getTargetRanges()`, like jsdom and happy-dom: editors and React Aria feature-detect it to
 * switch to native `beforeinput` handling, which suites written for jsdom do not exercise
 * (docs/deviations.md). There is no editing model to produce target ranges anyway.
 */
export class InputEvent extends UIEvent {
  #data: string | null;
  #isComposing: boolean;
  #inputType: string;
  #dataTransfer: DataTransfer | null;

  constructor(type: string, eventInitDict?: InputEventInit | null) {
    if (eventInitDict === FAST_INIT) {
      super(type, FAST_INIT);
      this.#data = fData;
      this.#dataTransfer = null;
      this.#inputType = fInputType;
      this.#isComposing = false;
      return;
    }
    if (type === undefined && arguments.length === 0) requireArgs(0, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    const data = d.data;
    this.#data = data === undefined || data === null ? null : toDOMString(data);
    this.#dataTransfer = (d.dataTransfer ?? null) as DataTransfer | null;
    this.#inputType = str(d.inputType, "");
    this.#isComposing = !!d.isComposing;
  }

  get data(): string | null {
    return this.#data;
  }
  get isComposing(): boolean {
    return this.#isComposing;
  }
  get inputType(): string {
    return this.#inputType;
  }
  get dataTransfer(): DataTransfer | null {
    return this.#dataTransfer;
  }
}
setToStringTag(InputEvent, 1);

// --- CompositionEvent -----------------------------------------------------------------------

export interface CompositionEventInit extends UIEventInit {
  data?: string;
}

/** https://w3c.github.io/uievents/#interface-compositionevent */
export class CompositionEvent extends UIEvent {
  #data: string;

  constructor(type: string, eventInitDict?: CompositionEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, eventInitDict);
    this.#data = str(((eventInitDict ?? NO_INIT) as Dict).data, "");
  }

  get data(): string {
    return this.#data;
  }

  /** https://w3c.github.io/uievents/#dom-compositionevent-initcompositionevent */
  initCompositionEvent(type: string, bubbles = false, cancelable = false, view: Window | null = null, data = ""): void {
    if (arguments.length === 0) argumentsRequired("initCompositionEvent", "CompositionEvent", 1, 0);
    if ((this._s.flags & EF_DISPATCH) !== 0) return;
    this.initUIEvent(type, bubbles, cancelable, view, 0);
    this.#data = toDOMString(data);
  }
}
setToStringTag(CompositionEvent, 1);

// --- TextEvent (legacy, createEvent("textevent") only) ---------------------------------------

/** https://w3c.github.io/uievents/#legacy-textevent-interface */
export class TextEvent extends UIEvent {
  #data: string;

  constructor(type: string, eventInitDict?: UIEventInit | null) {
    if (!isInternalConstruct()) throw new TypeError("Illegal constructor");
    super(type, eventInitDict);
    this.#data = "";
  }

  get data(): string {
    return this.#data;
  }

  initTextEvent(
    type: string,
    bubbles = false,
    cancelable = false,
    view: Window | null = null,
    data = "undefined",
  ): void {
    if ((this._s.flags & EF_DISPATCH) !== 0) return;
    this.initUIEvent(type, bubbles, cancelable, view, 0);
    this.#data = toDOMString(data);
  }
}
setToStringTag(TextEvent, 1);

// --- Touch / TouchList / TouchEvent ---------------------------------------------------------

export interface TouchInit {
  identifier: number;
  target: EventTarget;
  clientX?: number;
  clientY?: number;
  screenX?: number;
  screenY?: number;
  pageX?: number;
  pageY?: number;
  radiusX?: number;
  radiusY?: number;
  rotationAngle?: number;
  force?: number;
  altitudeAngle?: number;
  azimuthAngle?: number;
  touchType?: "direct" | "stylus";
}

/**
 * https://w3c.github.io/touch-events/#touch-interface
 * Deviation: `target` is the init target as-is; touch target lists are retargeted on the
 * event path but Touch objects are not re-created per path entry.
 */
export class Touch {
  #identifier: number;
  #target: EventTarget;
  #clientX: number;
  #clientY: number;
  #screenX: number;
  #screenY: number;
  #pageX: number;
  #pageY: number;
  #radiusX: number;
  #radiusY: number;
  #rotationAngle: number;
  #force: number;
  #altitudeAngle: number;
  #azimuthAngle: number;
  #touchType: string;

  constructor(touchInitDict: TouchInit) {
    requireArgs(arguments.length, 1, "Touch");
    const d = dict(touchInitDict, "Touch");
    if (d === null || d.identifier === undefined)
      throw new TypeError("Failed to construct 'Touch': required member identifier is undefined.");
    if (d.target === undefined)
      throw new TypeError("Failed to construct 'Touch': required member target is undefined.");
    const n = "Touch";
    // TouchInit's members in lexicographic order.
    this.#altitudeAngle = double(d.altitudeAngle, "altitudeAngle", n);
    this.#azimuthAngle = double(d.azimuthAngle, "azimuthAngle", n);
    this.#clientX = double(d.clientX, "clientX", n);
    this.#clientY = double(d.clientY, "clientY", n);
    this.#force = float(d.force, "force", n);
    this.#identifier = toLong(d.identifier);
    this.#pageX = double(d.pageX, "pageX", n);
    this.#pageY = double(d.pageY, "pageY", n);
    this.#radiusX = float(d.radiusX, "radiusX", n);
    this.#radiusY = float(d.radiusY, "radiusY", n);
    this.#rotationAngle = float(d.rotationAngle, "rotationAngle", n);
    this.#screenX = double(d.screenX, "screenX", n);
    this.#screenY = double(d.screenY, "screenY", n);
    this.#target = d.target as EventTarget;
    this.#touchType = str(d.touchType, "direct");
  }

  get identifier(): number {
    return this.#identifier;
  }
  get target(): EventTarget {
    return this.#target;
  }
  get clientX(): number {
    return this.#clientX;
  }
  get clientY(): number {
    return this.#clientY;
  }
  get screenX(): number {
    return this.#screenX;
  }
  get screenY(): number {
    return this.#screenY;
  }
  get pageX(): number {
    return this.#pageX;
  }
  get pageY(): number {
    return this.#pageY;
  }
  get radiusX(): number {
    return this.#radiusX;
  }
  get radiusY(): number {
    return this.#radiusY;
  }
  get rotationAngle(): number {
    return this.#rotationAngle;
  }
  get force(): number {
    return this.#force;
  }
  get altitudeAngle(): number {
    return this.#altitudeAngle;
  }
  get azimuthAngle(): number {
    return this.#azimuthAngle;
  }
  get touchType(): string {
    return this.#touchType;
  }
}
setToStringTag(Touch, 1);

/** https://w3c.github.io/touch-events/#touchlist-interface (static list with own index properties). */
export class TouchList {
  [index: number]: Touch;
  #items: Touch[];

  constructor() {
    if (!isInternalConstruct()) throw new TypeError("Illegal constructor");
    this.#items = [];
  }

  /** @internal */
  static _create(items: Touch[]): TouchList {
    const prev = isInternalConstruct();
    const list = prev ? new TouchList() : withConstruct(() => new TouchList());
    list.#items = items;
    for (let i = 0; i < items.length; i++)
      Object.defineProperty(list, i, { value: items[i], enumerable: true, configurable: true });
    return list;
  }

  get length(): number {
    return this.#items.length;
  }

  item(index: number): Touch | null {
    return this.#items[toUnsignedLong(index)] ?? null;
  }

  [Symbol.iterator](): IterableIterator<Touch> {
    return this.#items[Symbol.iterator]();
  }
}
setToStringTag(TouchList);

export interface TouchEventInit extends EventModifierInit {
  touches?: Touch[];
  targetTouches?: Touch[];
  changedTouches?: Touch[];
}

/**
 * sequence<Touch> conversion, relaxed: Touch instances and touch-like plain objects are kept
 * as-is (jsdom has no Touch interface and exposes whatever was passed; Testing Library users
 * write `fireEvent.touchStart(el, { touches: [{ clientX }] })`). Primitives still throw.
 * docs/deviations.md.
 */
function touchSequence(v: unknown, member: string): Touch[] {
  if (v === undefined || v === null) return [];
  const out = Array.from(v as Iterable<unknown>);
  for (const t of out) {
    if (t === null || (typeof t !== "object" && typeof t !== "function")) {
      throw new TypeError(
        `Failed to construct 'TouchEvent': Failed to read the '${member}' property from 'TouchEventInit': Failed to convert value to 'Touch'.`,
      );
    }
  }
  return out as Touch[];
}

/** https://w3c.github.io/touch-events/#touchevent-interface */
export class TouchEvent extends UIEvent {
  #touches: TouchList;
  #targetTouches: TouchList;
  #changedTouches: TouchList;
  #mods: number;

  constructor(type: string, eventInitDict?: TouchEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, eventInitDict);
    const d = (eventInitDict ?? NO_INIT) as Dict;
    // EventModifierInit's members, then TouchEventInit's.
    this.#mods = modifiers(d);
    this.#changedTouches = TouchList._create(touchSequence(d.changedTouches, "changedTouches"));
    this.#targetTouches = TouchList._create(touchSequence(d.targetTouches, "targetTouches"));
    this.#touches = TouchList._create(touchSequence(d.touches, "touches"));
    this._s.flags |= EF_TOUCH_EVENT;
  }

  get touches(): TouchList {
    return this.#touches;
  }
  get targetTouches(): TouchList {
    return this.#targetTouches;
  }
  get changedTouches(): TouchList {
    return this.#changedTouches;
  }
  get altKey(): boolean {
    return (this.#mods & M_ALT) !== 0;
  }
  get metaKey(): boolean {
    return (this.#mods & M_META) !== 0;
  }
  get ctrlKey(): boolean {
    return (this.#mods & M_CTRL) !== 0;
  }
  get shiftKey(): boolean {
    return (this.#mods & M_SHIFT) !== 0;
  }

  getModifierState(keyArg: string): boolean {
    return modifierState(this.#mods, toDOMString(keyArg));
  }

  /** @internal https://dom.spec.whatwg.org/#event-touch-target-list */
  _touchTargetList(): EventTarget[] {
    const out: EventTarget[] = [];
    for (const list of [this.#touches, this.#targetTouches, this.#changedTouches]) {
      for (const t of list) {
        // Touch-like plain objects carry `target` (if any) as a normal property.
        const target = (t as { target?: unknown }).target;
        if (target !== null && typeof target === "object") out.push(target as EventTarget);
      }
    }
    return out;
  }
}
setToStringTag(TouchEvent, 1);

// --- ClipboardEvent -------------------------------------------------------------------------

export interface ClipboardEventInit extends EventInit {
  clipboardData?: DataTransfer | null;
}

/** https://w3c.github.io/clipboard-apis/#clipboardevent */
export class ClipboardEvent extends Event {
  #clipboardData: DataTransfer | null;

  constructor(type: string, eventInitDict?: ClipboardEventInit | null) {
    requireArgs(arguments.length, 1, new.target);
    super(type, eventInitDict);
    // Lenient (no DataTransfer type check): Testing Library passes plain objects here.
    this.#clipboardData = (eventInitDict?.clipboardData ?? null) as DataTransfer | null;
  }

  get clipboardData(): DataTransfer | null {
    return this.#clipboardData;
  }
}
setToStringTag(ClipboardEvent, 1);

// WebIDL: attributes and operations are enumerable prototype members.
exposeMembers(
  UIEvent,
  FocusEvent,
  MouseEvent,
  PointerEvent,
  WheelEvent,
  DragEvent,
  KeyboardEvent,
  InputEvent,
  CompositionEvent,
  TextEvent,
  Touch,
  TouchList,
  TouchEvent,
  ClipboardEvent,
);

// --- fast internal factories for @ctrl/dom/user-event ---------------------------------------
// Pre-validated construction of the four interfaces user-event creates most often, skipping the
// 14-property modifier scan and 25-45 WebIDL dictionary member reads when the init uses defaults.

function baseFlags(bubbles: boolean, cancelable: boolean, composed: boolean, extra: number): number {
  let f = EF_INITIALIZED | extra;
  if (bubbles) f |= EF_BUBBLES;
  if (cancelable) f |= EF_CANCELABLE;
  if (composed) f |= EF_COMPOSED;
  return f;
}

export function createFastMouseEvent(
  type: string,
  bubbles: boolean,
  cancelable: boolean,
  composed: boolean,
  mods: number,
  detail: number,
  button: number,
  buttons: number,
): MouseEvent {
  setFastEventFlags(baseFlags(bubbles, cancelable, composed, EF_MOUSE_EVENT));
  fDetail = detail;
  fMods = mods;
  fButton = button;
  fButtons = buttons;
  return new MouseEvent(type, FAST_INIT as MouseEventInit);
}

export function createFastPointerEvent(
  type: string,
  bubbles: boolean,
  cancelable: boolean,
  composed: boolean,
  mods: number,
  button: number,
  buttons: number,
  pointerId: number,
  pressure: number,
  pointerType: string,
  isPrimary: boolean,
): PointerEvent {
  setFastEventFlags(baseFlags(bubbles, cancelable, composed, EF_MOUSE_EVENT));
  fDetail = 0;
  fMods = mods;
  fButton = button;
  fButtons = buttons;
  fPointerId = pointerId;
  fPressure = pressure;
  fPointerType = pointerType;
  fIsPrimary = isPrimary;
  return new PointerEvent(type, FAST_INIT as PointerEventInit);
}

export function createFastKeyboardEvent(
  type: string,
  bubbles: boolean,
  cancelable: boolean,
  composed: boolean,
  mods: number,
  key: string,
  code: string,
  location: number,
  repeat: boolean,
  charCode: number,
  keyCode: number,
): KeyboardEvent {
  setFastEventFlags(baseFlags(bubbles, cancelable, composed, 0));
  fDetail = 0;
  fMods = mods;
  fKey = key;
  fCode = code;
  fLocation = location;
  fRepeat = repeat;
  fCharCode = charCode;
  fKeyCode = keyCode;
  return new KeyboardEvent(type, FAST_INIT as KeyboardEventInit);
}

export function createFastInputEvent(
  type: string,
  bubbles: boolean,
  cancelable: boolean,
  composed: boolean,
  data: string | null,
  inputType: string,
): InputEvent {
  setFastEventFlags(baseFlags(bubbles, cancelable, composed, 0));
  fDetail = 0;
  fData = data;
  fInputType = inputType;
  const ev = new InputEvent(type, FAST_INIT as InputEventInit);
  fData = null;
  return ev;
}
