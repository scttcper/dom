// https://dom.spec.whatwg.org/#interface-htmlcollection
//
// OWNER: dom-core.
//
// Live collection over a root and a filter. ParentNode.children keeps a local array after
// the first read. tree.ts updates it for appends and removals at either end, and drops it
// for other edits. Front removals advance an offset rather than shifting a large array.
// Unrelated mutations leave it alone.
//
// Descendant collections store their snapshots in the document, stamped with its version.
// Collections depending only on tree structure and tag names (getElementsByTagName,
// select.options, table.rows, ...) use `Document[$treeVersion]` so setting a class or
// `selected` on each member while iterating does not make every read rebuild the list.
// form.elements and fieldset.elements also depend on form owners and element categories, so
// they use nodes/derived.ts controlsVersion for the same reason.
//
// Indexed reads use getters on HTMLCollection.prototype. Only collections with named access
// (form.elements and document.forms) need a Proxy, which also handles new indices.
//
// State is kept in ONE non-enumerable own symbol-keyed property (`[$coll]`, keys.ts) so that
// (a) `Object.keys(coll)` / `Object.getOwnPropertyNames(coll)` stay clean for jest/pretty-format
// and WebIDL (https://webidl.spec.whatwg.org/#legacy-platform-object-property-enumeration) and
// (b) a named-properties Proxy can forward to it.
//
// Subclasses (html agent: HTMLFormControlsCollection, HTMLOptionsCollection, document.forms,
// table.rows, ...) override `_collect(out)`, keeping the base class's version-stamped caching.
// Everything else (length, item, namedItem, indexed access, iteration) goes through
// `_snapshot()`.

import { nodeCache, type NodeCache } from "../nodes/cache.ts";
import { cachedSnapshot, controlsVersion, storeSnapshot } from "../nodes/derived.ts";
import { ELEMENT_NODE, F_CHILD_ELEMENTS, HTML_NS } from "../nodes/constants.ts";
import type { Element } from "../nodes/Element.ts";
import type { NodeImpl } from "../nodes/NodeImpl.ts";
import { attr } from "../nodes/attributes.ts";
import { nextElementInTree } from "../nodes/traverse.ts";
import { arrayIndex, ensureIndexGetters, lazyIndexGetterTable, isArrayIndex } from "./indexed.ts";
import { CollectionIterator, defineCollectionIterator, iterableTarget } from "./iterator.ts";
import { $children, $coll, $descendantCollections, $impl, $treeVersion, $version } from "../keys.ts";

export type ElementFilter = (el: NodeImpl) => boolean;

/**
 * What the members depend on: only the tree and tag names (true), those plus the form owner and
 * category of form controls ("controls"), or any state of the document (false).
 */
export type Structural = boolean | "controls";

/** @internal Monomorphic state record of an HTMLCollection. */
export class CollectionState {
  declare root: NodeImpl;
  /** ParentNode.children: null until read. Undefined for descendant collections. */
  declare children: Element[] | null | undefined;
  declare childStart: number;
  declare filter: ElementFilter | null;
  declare structural: Structural;

  constructor(root: NodeImpl, childrenOnly: boolean, filter: ElementFilter | null, structural: Structural) {
    this.root = root;
    this.children = childrenOnly ? null : undefined;
    this.childStart = 0;
    this.filter = filter;
    this.structural = structural;
  }
}

export class HTMLCollection {
  declare [$coll]: CollectionState;

  /** @internal Use the static factories or a subclass. */
  constructor(
    root: NodeImpl,
    childrenOnly = false,
    filter: ElementFilter | null = null,
    structural: Structural = false,
  ) {
    Object.defineProperty(this, $coll, { value: new CollectionState(root, childrenOnly, filter, structural) });
    ensureIndexGetters(table, 256);
  }

  /** @internal Element children of `root` (ParentNode.children). */
  static _childrenOf(root: NodeImpl): HTMLCollection {
    const collection = new HTMLCollection(root, true, null, true);
    // A caller can hold this collection and read a new index without touching length.
    root.flags |= F_CHILD_ELEMENTS;
    if (root.childCount > table.count) collection._snapshot();
    return collection;
  }

  /**
   * @internal Descendant elements of `root` matching `filter`, in tree order; `structural` says
   * what `filter` reads.
   */
  static _descendants(root: NodeImpl, structural: Structural, filter: ElementFilter | null): HTMLCollection {
    return indexDescendants(new HTMLCollection(root, false, filter, structural));
  }

  /**
   * @internal Fill `out` with the members in tree order. Subclasses override this for custom
   * membership; it runs only when the document changed since the last snapshot.
   */
  _collect(out: Element[]): void {
    const s = this[$coll];
    const root = s.root;
    const filter = s.filter;
    if (filter === null) {
      for (let n = nextElementInTree(root, root); n !== null; n = nextElementInTree(n, root))
        out.push(n.node as Element);
    } else {
      for (let n = nextElementInTree(root, root); n !== null; n = nextElementInTree(n, root)) {
        if (filter(n)) out.push(n.node as Element);
      }
    }
  }

  /** @internal Current members (shared array: do not mutate). */
  _snapshot(): Element[] {
    const s = this[$coll];
    let children = s.children;
    if (children !== undefined) {
      if (children === null) {
        children = [];
        for (let c = s.root.first; c !== null; c = c.next)
          if (c.type === ELEMENT_NODE) children.push(c.node as Element);
        s.children = children;
      }
      if (s.childStart !== 0) compactChildren(s, children);
      if (children.length > table.count) ensureIndexGetters(table, children.length);
      return children;
    }
    const items = descendantMembers(this);
    if (items.length > table.count) ensureIndexGetters(table, items.length);
    return items;
  }

  get length(): number {
    const s = this[$coll];
    const n = (s.children ?? this._snapshot()).length - s.childStart;
    if (n > table.count) ensureIndexGetters(table, n);
    return n;
  }

  /** https://dom.spec.whatwg.org/#dom-htmlcollection-item */
  item(index: number): Element | null {
    const i = Number(index) >>> 0;
    return indexedMember(this, i) ?? null;
  }

  /** https://dom.spec.whatwg.org/#dom-htmlcollection-nameditem-key */
  namedItem(key: string): Element | null {
    const name = String(key);
    if (name === "") return null;
    const s = this[$coll];
    const items = s.children ?? this._snapshot();
    for (let i = s.childStart; i < items.length; i++) {
      const impl = items[i][$impl];
      if (impl.id === name) return items[i];
      if (impl.ns === HTML_NS && attr(impl, "name") === name) return items[i];
    }
    return null;
  }

  /** https://dom.spec.whatwg.org/#ref-for-dfn-supported-property-names */
  _supportedPropertyNames(): string[] {
    const names = new Set<string>();
    const s = this[$coll];
    const items = s.children ?? this._snapshot();
    for (let i = s.childStart; i < items.length; i++) {
      const impl = items[i][$impl];
      if (impl.id !== "") names.add(impl.id);
      if (impl.ns === HTML_NS) {
        const n = attr(impl, "name");
        if (n !== null && n !== "") names.add(n);
      }
    }
    return [...names];
  }

  [index: number]: Element;
  declare [Symbol.iterator]: () => ArrayIterator<Element>;
}

/** Read a descendant collection internally without installing a prototype accessor
 * for every index (e.g. a lone rowIndex read on a large table). */
export function descendantMembers(collection: HTMLCollection): Element[] {
  const s = collection[$coll];
  const doc = s.root.doc;
  const structural = s.structural;
  const version =
    structural === true ? doc[$treeVersion] : structural === "controls" ? controlsVersion(doc) : doc[$version];
  const cached = cachedSnapshot<Element>(doc, s, version);
  if (cached !== undefined) return cached;
  const items: Element[] = [];
  collection._collect(items);
  storeSnapshot(doc, s, version, items);
  return items;
}

/** Release obsolete members immediately, even if the collection is never read again. */
export function dropChildElements(parent: NodeImpl): void {
  const s = parent.node[$children]![$coll];
  s.children = null;
  s.childStart = 0;
}

export function childElementInserted(parent: NodeImpl, node: NodeImpl, child: NodeImpl | null): void {
  if (node.type !== ELEMENT_NODE) return;
  const s = parent.node[$children]![$coll];
  const items = s.children;
  if (items) {
    const n = items.length - s.childStart + 1;
    if (child === null) items.push(node.node as Element);
    else dropChildElements(parent);
    if (n > table.count) ensureIndexGetters(table, n);
  } else if (parent.childCount > table.count) {
    // Without a snapshot, childCount bounds the element count even after a prepend.
    ensureIndexGetters(table, parent.childCount);
  }
}

export function childElementRemoved(parent: NodeImpl, node: NodeImpl): void {
  if (node.type !== ELEMENT_NODE) return;
  const s = parent.node[$children]![$coll];
  const items = s.children;
  if (!items) return;
  const start = s.childStart;
  if (items[items.length - 1] === node.node) {
    items.pop();
  } else if (items[start] === node.node) {
    if (start === 0 && items.length <= 64) {
      items.shift();
      return;
    }
    // Release the removed wrapper now, and move survivors only once per half-array drained.
    (items as (Element | undefined)[])[start] = undefined;
    s.childStart = start + 1;
  } else {
    dropChildElements(parent);
    return;
  }
  if (s.childStart * 2 >= items.length && s.childStart !== 0) compactChildren(s, items);
}

function compactChildren(s: CollectionState, items: Element[]): void {
  const start = s.childStart;
  const n = items.length - start;
  for (let i = 0; i < n; i++) items[i] = items[start + i];
  items.length = n;
  s.childStart = 0;
}

/** @@iterator (collections/iterator.ts): read the logical index without compacting children. */
const values = {
  values(this: unknown) {
    const collection = iterableTarget(this);
    if (!(collection instanceof HTMLCollection)) return new CollectionIterator(collection, false);
    return new CollectionIterator(collection, collection[$coll].children === undefined ? true : indexedMember);
  },
}.values;

defineCollectionIterator(HTMLCollection, values, false);

const table = lazyIndexGetterTable(HTMLCollection.prototype, indexedMember);

// All filters on a root share one upper bound. Even an attribute change can make
// every descendant match, without giving length or item() a chance to run first.
function countDescendants(root: NodeImpl): number {
  let count = 0;
  for (let n = nextElementInTree(root, root); n !== null; n = nextElementInTree(n, root)) count++;
  return count;
}

/** Register a publicly exposed collection once per root. Internal snapshots need no getters. */
export function indexDescendants<C extends HTMLCollection>(collection: C): C {
  const root = collection[$coll].root;
  const cache = nodeCache(root);
  if (cache.descendantBound === -1) {
    root.doc[$descendantCollections] = true;
    const count = countDescendants(root);
    cache.descendantBound = count;
    ensureIndexGetters(table, count);
  }
  return collection;
}

/** Charge an inserted subtree or a whole fragment to each collection root above it. */
export function descendantsInserted(parent: NodeImpl, first: NodeImpl, last = first): void {
  if (first === last && first.type !== ELEMENT_NODE) return;
  let added = first === last && first.first === null ? 1 : 0;
  for (let root: NodeImpl | null = parent; root !== null; root = root.parent) {
    const cache = root.cache as NodeCache | null;
    if (cache === null || cache.descendantBound === -1) continue;
    if (added === 0) {
      for (let n = first; ; n = n.next!) {
        if (n.type === ELEMENT_NODE) added += 1 + countDescendants(n);
        if (n === last) break;
      }
      if (added === 0) return;
    }
    let count = cache.descendantBound + added;
    if (count > table.count) {
      // Removals make the bound conservative. Recount before growing so repeated
      // moves or replacements can't keep installing more getters.
      count = countDescendants(root);
      if (count > table.count / 2) ensureIndexGetters(table, Math.max(count, table.count + 1));
    }
    cache.descendantBound = count;
  }
}

function indexedMember(self: object, i: number): Element | undefined {
  const collection = self as HTMLCollection;
  const s = collection[$coll];
  const items = s.children ?? collection._snapshot();
  const start = s.childStart;
  const n = items.length - start;
  if (n > table.count) ensureIndexGetters(table, n);
  return i < n ? items[start + i] : undefined;
}

/** @internal Make sure prototype index getters cover `n` items (subclasses that override both `_snapshot` and `length`). */
export function ensureCollectionIndexGetters(n: number): void {
  if (table.count > 0) ensureIndexGetters(table, n);
}

/**
 * Wrap a collection in a Proxy that implements WebIDL named properties
 * (https://webidl.spec.whatwg.org/#legacy-platform-object-getownproperty) on top of
 * `namedItem` / `_supportedPropertyNames`. Use only where named access is common enough to
 * justify the per-read Proxy cost (form.elements, document.forms).
 */
export function withNamedProperties<C extends HTMLCollection>(collection: C): C {
  return new Proxy<C>(collection, namedProperties);
}

const namedProperties: ProxyHandler<HTMLCollection> = {
  get(target, key) {
    // One chain walk for members and index getters (the common reads); only an undefined
    // result needs `in` to tell an absent key, which may be a name, from a member that is undefined.
    const value = key === "length" ? target.length : target[key as keyof HTMLCollection];
    if (value !== undefined || typeof key === "symbol" || key in target) return value;
    // Form controls can live outside the form, so a subtree bound cannot cover them.
    if (isArrayIndex(key)) return target.item(Number(key)) ?? undefined;
    return target.namedItem(key) ?? undefined;
  },
  has(target, key) {
    const i = arrayIndex(key);
    if (i >= 0) return i < target.length;
    return key in target || (typeof key === "string" && target.namedItem(key) !== null);
  },
  ownKeys(target) {
    const keys: (string | symbol)[] = [];
    const n = target.length;
    for (let i = 0; i < n; i++) keys.push(String(i));
    for (const name of target._supportedPropertyNames()) if (!(name in target)) keys.push(name);
    for (const k of Reflect.ownKeys(target)) keys.push(k);
    return keys;
  },
  getOwnPropertyDescriptor(target, key) {
    if (typeof key === "string") {
      if (isArrayIndex(key)) {
        const item = target.item(Number(key));
        return item === null ? undefined : { value: item, writable: false, enumerable: true, configurable: true };
      }
      if (!(key in target)) {
        const item = target.namedItem(key);
        if (item !== null) return { value: item, writable: false, enumerable: false, configurable: true };
      }
    }
    return Reflect.getOwnPropertyDescriptor(target, key);
  },
  set(target, key, value) {
    if (typeof key === "string" && (isArrayIndex(key) || target.namedItem(key) !== null)) return false;
    return Reflect.set(target, key, value, target);
  },
  defineProperty(target, key, descriptor) {
    if (typeof key === "string" && (isArrayIndex(key) || target.namedItem(key) !== null)) return false;
    return Reflect.defineProperty(target, key, descriptor);
  },
  deleteProperty(target, key) {
    if (typeof key === "string" && isArrayIndex(key)) return Number(key) >= target.length;
    if (typeof key === "string" && !(key in target) && target.namedItem(key) !== null) return false;
    return Reflect.deleteProperty(target, key);
  },
};
