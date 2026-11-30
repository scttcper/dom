// Interface objects are shared, module-level classes (docs/deviations.md), so a patch a test file
// makes to them (`HTMLElement.prototype.scrollIntoView = jest.fn()`, spies on prototype getters,
// `Element.prototype.setPointerCapture ??= ...` in setup files) would outlive the file in a
// reused worker (Jest always; Vitest with `isolate: false`). jsdom avoids this by creating new
// interfaces per window; we snapshot instead.
//
// `captureInterfaceBaseline()` records, once per process, the own property descriptors of every
// interface object, its `prototype`, and every prototype up the chain to Object.prototype that
// belongs to an interface. `restoreInterfaces()` diffs the current state against it and puts
// back changed, added and removed properties. Environments call capture at setup (before any
// test code) and restore at teardown.

import { constants as vmConstants, createContext, runInContext } from "node:vm";
import { sharedAccessor, unsharedDefineProperty } from "./shared-accessors.ts";
import { windowInterfaces, Window } from "./Window.ts";
import { defineHidden } from "../webidl-runtime.ts";

type InterfaceSnapshot = {
  target: object;
  keys: PropertyKey[];
  descriptors: Array<PropertyDescriptor | null>;
  /** 0 = array index (skip), 1 = plain data property, 2 = accessor property. */
  kind: Uint8Array;
  /** Original `desc.value` for data properties (`kind[j] === 1`). */
  values: unknown[];
  /** Last non-index string key and last symbol key (OrdinaryOwnPropertyKeys groups strings before symbols). */
  lastStringIdx: number;
  lastSymbolIdx: number;
  extensible: boolean;
  keySet: Set<PropertyKey> | null;
};
type Snapshot = InterfaceSnapshot[];

let baseline: Snapshot | null = null;
/** Targets touched through `guardInterfaceDefinitions` or `markInterfaceTouched` since the last restore. */
const touchedByDefine = new Set<object>();
/** True while the current test file runs in a realm guarded by `guardInterfaceDefinitions`. */
let guardedRealmActive = false;

/** Mark a shared interface object/prototype as modified via `Object.defineProperty` outside the guarded realm. */
export function markInterfaceTouched(target: object): void {
  if (guarded !== null && guarded.has(target)) touchedByDefine.add(target);
}

function targets(): object[] {
  const out = new Set<object>();
  const interfaces = windowInterfaces();
  for (const name in interfaces) {
    const value = interfaces[name];
    if (value === null || (typeof value !== "object" && typeof value !== "function")) continue;
    out.add(value as object);
    const proto = (value as { prototype?: unknown }).prototype;
    if (typeof value === "function" && proto !== null && typeof proto === "object") out.add(proto);
  }
  out.add(Window.prototype);
  return [...out];
}

function snapshot(target: object): InterfaceSnapshot {
  const keys = Reflect.ownKeys(target);
  const len = keys.length;
  const descriptors = new Array<PropertyDescriptor | null>(len);
  const kind = new Uint8Array(len);
  const values = new Array<unknown>(len);
  let lastStringIdx = -1;
  let lastSymbolIdx = -1;
  for (let i = 0; i < len; i++) {
    const key = keys[i];
    if (isArrayIndex(key)) {
      descriptors[i] = null;
      continue;
    }
    if (typeof key === "string") lastStringIdx = i;
    else lastSymbolIdx = i;
    const desc = Object.getOwnPropertyDescriptor(target, key)!;
    descriptors[i] = desc;
    if (desc.get === undefined && desc.set === undefined) {
      kind[i] = 1;
      values[i] = desc.value;
    } else {
      kind[i] = 2;
    }
  }
  return {
    target,
    keys,
    descriptors,
    kind,
    values,
    lastStringIdx,
    lastSymbolIdx,
    extensible: Object.isExtensible(target),
    keySet: null,
  };
}

/** The objects in the baseline (interface objects and their prototypes). */
let guarded: WeakSet<object> | null = null;

/** Record the pristine interface state (first call wins; later calls are no-ops). */
export function captureInterfaceBaseline(): void {
  if (baseline !== null) return;
  baseline = [];
  guarded = new WeakSet();
  for (const t of targets()) {
    baseline.push(snapshot(t));
    guarded.add(t);
  }
  ownObjectCreateMaps();
}

/** A realm that lives as long as the process (see ownObjectCreateMaps). */
let mapOwner: ((prototypes: object[]) => unknown[]) | null = null;
/** Objects it made: they keep the maps it owns alive (V8 holds the cache weakly). */
// oxlint-disable-next-line no-unused-vars -- held, never read
let ownedObjects: unknown[] = [];

/**
 * V8 caches the map `Object.create(proto)` builds on `proto`, with the calling realm's `Object`
 * as its constructor, and reuses it from every realm. For prototypes every test file shares — the
 * interface prototypes, and the outer realm's Object.prototype, which every `module.exports` Jest
 * makes inherits from and bundlers' CommonJS interop (`__toESM`) hands to Object.create — the
 * first test file to call it would own the map, and the objects each later file makes with it
 * would keep that file's realm (window, document, module graph) alive for the rest of the worker.
 * So a small permanent realm makes them first. Again after each restore: changing a prototype can
 * replace its map, and the cache with it.
 */
function ownObjectCreateMaps(): void {
  if (baseline === null) return;
  const owner = (mapOwner ??= runInContext(
    "(prototypes) => prototypes.map((p) => Object.create(p))",
    createContext(vmConstants.DONT_CONTEXTIFY),
  ) as (prototypes: object[]) => unknown[]);
  const prototypes: object[] = [Object.prototype];
  for (let i = 0; i < baseline.length; i++) {
    const target = baseline[i].target;
    if (typeof target !== "function") prototypes.push(target);
  }
  ownedObjects = owner(prototypes);
}

type Descriptors = Record<PropertyKey, PropertyDescriptor>;
type RealmGlobal = { Object: ObjectConstructor; Reflect: typeof Reflect };

/** `desc` with `configurable: true` when it would define a non-configurable property. */
function configurableDescriptor(desc: PropertyDescriptor): PropertyDescriptor {
  return desc !== null && typeof desc === "object" && desc.configurable !== true
    ? { ...desc, configurable: true }
    : desc;
}

/**
 * Make properties a test file defines on interface objects and prototypes configurable, so
 * `restoreInterfaces()` can undo them. `Object.defineProperty`/`defineProperties` default to
 * non-configurable: shadow-dom-testing-library adds `ShadowRoot.prototype.outerHTML` that way,
 * the getter outlived its file, and the next file in the worker crashed reading
 * `ShadowRoot.prototype.outerHTML` (it calls the getter on the prototype). Patches `realm`'s own
 * `Object.defineProperty`, `Object.defineProperties` and `Reflect.defineProperty` (a test file's
 * vm global has its own intrinsics; @ctrl/dom's code in the outer realm is unaffected). Call after
 * `captureInterfaceBaseline()`. docs/deviations.md.
 */
export function guardInterfaceDefinitions(realm: RealmGlobal): void {
  const set = guarded;
  if (set === null) return;
  guardedRealmActive = true;
  const O = realm.Object;
  const R = realm.Reflect;
  // One wrapper per realm: this one shares React's accessors too (shared-accessors.ts).
  const defineProperty = unsharedDefineProperty(O);
  const defineProperties = O.defineProperties;
  const reflectDefineProperty = R.defineProperty;
  // CPU profiles charge the native defineProperty's work to these wrappers: in Sentry's suite
  // `defineProperty` here showed ~1 s of self time, which was React's dev-mode defineProperty
  // calls on every element. Turning the guard off changed neither wall time nor CPU time.
  const wrappers = {
    defineProperty<T>(o: T, key: PropertyKey, desc: PropertyDescriptor & ThisType<unknown>): T {
      if (set.has(o as object)) {
        touchedByDefine.add(o as object);
        return defineProperty(o, key, configurableDescriptor(desc));
      }
      return defineProperty(o, key, sharedAccessor(o, key, desc));
    },
    defineProperties<T>(o: T, props: Descriptors & ThisType<unknown>): T {
      if (!set.has(o as object) || props === null || typeof props !== "object") return defineProperties(o, props);
      touchedByDefine.add(o as object);
      const coerced: Descriptors = {};
      for (const key of Reflect.ownKeys(props)) {
        if (Object.getOwnPropertyDescriptor(props, key)?.enumerable)
          coerced[key as string] = configurableDescriptor((props as Record<PropertyKey, PropertyDescriptor>)[key]);
      }
      return defineProperties(o, coerced);
    },
    reflectDefineProperty(o: object, key: PropertyKey, desc: PropertyDescriptor): boolean {
      if (set.has(o)) {
        touchedByDefine.add(o);
        return reflectDefineProperty(o, key, configurableDescriptor(desc));
      }
      return reflectDefineProperty(o, key, desc);
    },
  };
  // Same names and lengths as the originals; data properties like the intrinsics' (writable,
  // configurable, not enumerable: what defineHidden defines).
  Object.defineProperty(wrappers.reflectDefineProperty, "name", { value: "defineProperty" });
  defineHidden(O, "defineProperty", wrappers.defineProperty);
  defineHidden(O, "defineProperties", wrappers.defineProperties);
  defineHidden(R, "defineProperty", wrappers.reflectDefineProperty);
}

/** https://tc39.es/ecma262/#array-index (canonical numeric strings below 2^32 - 1). */
function isArrayIndex(key: PropertyKey): boolean {
  if (typeof key !== "string" || key === "" || key.length > 10) return false;
  const n = Number(key);
  return n >>> 0 === n && n !== 4294967295 && String(n) === key;
}

function sameDescriptor(a: PropertyDescriptor, b: PropertyDescriptor): boolean {
  return (
    a.value === b.value &&
    a.get === b.get &&
    a.set === b.set &&
    a.writable === b.writable &&
    a.enumerable === b.enumerable &&
    a.configurable === b.configurable
  );
}

function checkLastKey(original: InterfaceSnapshot, idx: number): boolean {
  if (idx === -1) return true;
  const desc = original.descriptors[idx]!;
  const key = original.keys[idx];
  const target = original.target;
  if (original.kind[idx] === 1 && desc.writable === true && desc.configurable === true) {
    return Object.prototype.propertyIsEnumerable.call(target, key) === Boolean(desc.enumerable);
  }
  const current = Object.getOwnPropertyDescriptor(target, key);
  return current !== undefined && sameDescriptor(current, desc);
}

/** Fast check when `target` was never passed to `defineProperty` in a guarded realm. */
function isUntouchedTarget(original: InterfaceSnapshot, keys: PropertyKey[]): boolean {
  const origKeys = original.keys;
  const len = origKeys.length;
  if (keys.length !== len) return false;
  const target = original.target as Record<PropertyKey, unknown>;
  if (Object.isExtensible(target) !== original.extensible) return false;
  const kind = original.kind;
  const values = original.values;
  for (let j = 0; j < len; j++) {
    const key = origKeys[j];
    if (keys[j] !== key) return false;
    if (kind[j] === 1) {
      const cur = target[key];
      const orig = values[j];
      if (cur !== orig && !(cur !== cur && orig !== orig)) return false;
    }
  }
  // OrdinaryOwnPropertyKeys orders string keys before symbol keys, so deleting and reassigning
  // either the last string key or the last symbol key preserves key order while changing attributes.
  return checkLastKey(original, original.lastStringIdx) && checkLastKey(original, original.lastSymbolIdx);
}

/** Undo every change made to interface objects/prototypes since the baseline. Returns how many properties were restored. */
export function restoreInterfaces(): number {
  if (baseline === null) return 0;
  const canSkipUnchanged = guardedRealmActive;
  let restored = 0;
  for (let i = 0; i < baseline.length; i++) {
    const original = baseline[i];
    const target = original.target;
    const keys = Reflect.ownKeys(target);
    if (canSkipUnchanged && !touchedByDefine.has(target) && isUntouchedTarget(original, keys)) continue;
    // Added properties. Array-index keys are ours: collections/indexed.ts grows index getters on
    // collection prototypes on demand and remembers the bound, so deleting them would leave
    // `list[i]` undefined for every later file in the worker. Tests don't patch index keys.
    for (let j = 0; j < keys.length; j++) {
      const key = keys[j];
      if (key === original.keys[j] || (original.keySet ??= new Set(original.keys)).has(key) || isArrayIndex(key))
        continue;
      if (Reflect.deleteProperty(target, key)) restored++;
    }
    // Per key on purpose: one getOwnPropertyDescriptors call per target measured twice as slow
    // (0.5 → 1.0 ms per Jest test file; it also copies the collections' index getters).
    for (let j = 0; j < original.keys.length; j++) {
      const key = original.keys[j];
      const desc = original.descriptors[j];
      if (desc === null) continue;
      const current = Object.getOwnPropertyDescriptor(target, key);
      if (current !== undefined && sameDescriptor(current, desc)) continue;
      // Changed or removed.
      try {
        Object.defineProperty(target, key, desc);
        restored++;
      } catch {
        // Non-configurable now (frozen by the test): nothing we can do.
      }
    }
  }
  touchedByDefine.clear();
  guardedRealmActive = false;
  ownObjectCreateMaps();
  return restored;
}
