// https://html.spec.whatwg.org/#domstringmap (element.dataset)
//
// OWNER: dom-core. DOMStringMap's whole API is named properties on arbitrary keys
// ([LegacyOverrideBuiltIns]), so this is the one collection that is necessarily a Proxy. It
// is created lazily on the first `dataset` read; elements whose dataset is never touched pay
// nothing.

import { F_DATA_ATTRS } from '../nodes/constants.ts';
import type { NodeImpl } from '../nodes/NodeImpl.ts';
import { setToStringTag } from '../webidl-runtime.ts';
import {
  findAttributeByNamespace,
  isValidAttributeLocalName,
  removeAttributeRecord,
  setAttribute,
} from '../nodes/attributes.ts';

/** camelCase property name → `data-*` attribute name (set/delete conversion). */
function toAttributeName(name: string): string {
  let out = 'data-';
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c >= 65 && c <= 90) out += '-' + String.fromCharCode(c + 32);
    else out += name[i];
  }
  return out;
}

/** `data-*` attribute local name → camelCase property name, or null if it does not map. */
function toPropertyName(localName: string): string | null {
  if (!localName.startsWith('data-')) return null;
  let out = '';
  for (let i = 5; i < localName.length; i++) {
    const c = localName.charCodeAt(i);
    if (c >= 65 && c <= 90) return null;
    if (c === 0x2d && i + 1 < localName.length) {
      const d = localName.charCodeAt(i + 1);
      if (d >= 97 && d <= 122) {
        out += String.fromCharCode(d - 32);
        i++;
        continue;
      }
    }
    out += localName[i];
  }
  return out;
}

/** Cache of camelCase dataset key → `data-*` attribute name (null if key contains `-[a-z]`). */
const propToDataAttr = new Map<string, string | null>();

function toDataAttrForGet(name: string): string | null {
  const cached = propToDataAttr.get(name);
  if (cached !== undefined) return cached;
  let hasUpper = false;
  const len = name.length;
  for (let i = 0; i < len; i++) {
    const c = name.charCodeAt(i);
    if (c === 0x2d && i + 1 < len) {
      const d = name.charCodeAt(i + 1);
      if (d >= 97 && d <= 122) {
        if (len <= 64) {
          if (propToDataAttr.size >= 1024) propToDataAttr.clear();
          propToDataAttr.set(name, null);
        }
        return null;
      }
    } else if (c >= 65 && c <= 90) {
      hasUpper = true;
    }
  }
  const result = hasUpper ? toAttributeName(name) : 'data-' + name;
  // The entry count bounds the cache only if the keys are short: a long name is not remembered.
  if (len <= 64) {
    if (propToDataAttr.size >= 1024) propToDataAttr.clear();
    propToDataAttr.set(name, result);
  }
  return result;
}

/** https://html.spec.whatwg.org/#dom-domstringmap-nameditem — the value for `name`, or undefined. */
function getNamed(el: NodeImpl, name: string): string | undefined {
  if ((el.flags & F_DATA_ATTRS) === 0) return undefined;
  const attrs = el.attrs;
  if (attrs === null) return undefined;
  const target = toDataAttrForGet(name);
  if (target === null) return undefined;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a.localName === target && (a.rare === null || a.rare.ns === null)) return a.value;
  }
  return undefined;
}

function supportedNames(el: NodeImpl): string[] {
  const out: string[] = [];
  if ((el.flags & F_DATA_ATTRS) === 0) return out;
  const attrs = el.attrs;
  if (attrs === null) return out;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a.rare !== null && a.rare.ns !== null) continue;
    const p = toPropertyName(a.localName);
    if (p !== null) out.push(p);
  }
  return out;
}

/** https://html.spec.whatwg.org/#dom-domstringmap-setitem */
function setNamed(el: NodeImpl, name: string, value: string): void {
  for (let i = 0; i < name.length - 1; i++) {
    const d = name.charCodeAt(i + 1);
    if (name.charCodeAt(i) === 0x2d && d >= 97 && d <= 122) {
      throw new DOMException(`'${name}' is not a valid property name.`, 'SyntaxError');
    }
  }
  const attrName = toAttributeName(name);
  if (!isValidAttributeLocalName(attrName)) {
    throw new DOMException(`'${attrName}' is not a valid attribute name.`, 'InvalidCharacterError');
  }
  setAttribute(el, attrName, value);
}

/** https://html.spec.whatwg.org/#dom-domstringmap-removeitem */
function deleteNamed(el: NodeImpl, name: string): void {
  const a = findAttributeByNamespace(el, null, toAttributeName(name));
  if (a !== null) removeAttributeRecord(el, a);
}

/** The owning element, on each Proxy target (module-private; hidden by every trap). */
const OWNER = Symbol('DOMStringMap owner');

interface Target extends DOMStringMap {
  [OWNER]: NodeImpl;
}

// One handler for every DOMStringMap: per-instance closures cost ~400 bytes per `dataset`.
const handler: ProxyHandler<Target> = {
  get(t, key, receiver) {
    if (typeof key === 'string') {
      const v = getNamed(t[OWNER], key);
      if (v !== undefined) return v;
    } else if (key === OWNER) return undefined;
    return Reflect.get(t, key, receiver);
  },
  set(t, key, value, receiver) {
    if (typeof key === 'string') {
      setNamed(t[OWNER], key, String(value));
      return true;
    }
    if (key === OWNER) return false;
    return Reflect.set(t, key, value, receiver);
  },
  has(t, key) {
    if (typeof key === 'string' && getNamed(t[OWNER], key) !== undefined) return true;
    if (key === OWNER) return false;
    return Reflect.has(t, key);
  },
  deleteProperty(t, key) {
    if (typeof key === 'string') {
      // https://webidl.spec.whatwg.org/#legacy-platform-object-delete step 2: the deleter runs
      // only for a supported property name. `delete dataset["keep-it"]` names no property
      // (`data-keep-it` is `keepIt`), so it is an ordinary delete and the attribute stays.
      if (getNamed(t[OWNER], key) !== undefined) deleteNamed(t[OWNER], key);
      return true;
    }
    if (key === OWNER) return true;
    return Reflect.deleteProperty(t, key);
  },
  ownKeys(t) {
    const keys: (string | symbol)[] = supportedNames(t[OWNER]);
    for (const k of Reflect.ownKeys(t)) if (k !== OWNER && !keys.includes(k)) keys.push(k);
    return keys;
  },
  getOwnPropertyDescriptor(t, key) {
    if (typeof key === 'string') {
      const v = getNamed(t[OWNER], key);
      if (v !== undefined) return { value: v, writable: true, enumerable: true, configurable: true };
    } else if (key === OWNER) return undefined;
    return Reflect.getOwnPropertyDescriptor(t, key);
  },
  defineProperty(t, key, descriptor) {
    if (typeof key === 'string') {
      if (descriptor.get !== undefined || descriptor.set !== undefined) return false;
      setNamed(t[OWNER], key, String(descriptor.value));
      return true;
    }
    if (key === OWNER) return false;
    return Reflect.defineProperty(t, key, descriptor);
  },
};

/** @internal `element.dataset` for `el` (nodes/Element.ts). */
export function createDOMStringMap(el: NodeImpl): DOMStringMap {
  const target = Object.create(DOMStringMap.prototype) as Target;
  target[OWNER] = el;
  return new Proxy(target, handler);
}

export class DOMStringMap {
  [name: string]: string | undefined;

  /** @internal Use createDOMStringMap. */
  constructor(el: NodeImpl) {
    return createDOMStringMap(el);
  }
}

setToStringTag(DOMStringMap);
