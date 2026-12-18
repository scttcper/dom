// https://dom.spec.whatwg.org/#interface-domtokenlist
//
// OWNER: dom-core. Used for `classList`, `part`, and by the html agent for `relList`,
// `sandbox`, `htmlFor` (<output>), etc. (pass `supportedTokens` for interfaces whose spec
// defines them, e.g. relList).
//
// The token set is parsed lazily from the attribute value and cached until the value changes
// (string identity/equality check, no version stamps needed). For `class` the cache reuses the
// element's `NodeImpl.classes` split when it has no duplicates.

import { hasAsciiWhitespace } from "../ascii.ts";
import type { NodeImpl } from "../nodes/NodeImpl.ts";
import {
  attr,
  classTokens,
  removeAttributeByLocalName,
  setAttributeValue,
  splitOnAsciiWhitespace,
} from "../nodes/attributes.ts";
import { ensureIndexGetters, lazyIndexGetterTable } from "./indexed.ts";
import { defineCollectionIterator } from "./iterator.ts";

const EMPTY: string[] = [];

/** https://infra.spec.whatwg.org/#ordered-set (dedupe, keeping first occurrences). */
function orderedSet(tokens: readonly string[]): readonly string[] {
  const n = tokens.length;
  // Short class lists usually have no duplicates. Keep the shared array in that case.
  if (n <= 16) {
    for (let i = 1; i < n; i++) {
      if (tokens.indexOf(tokens[i]) !== i) return [...new Set(tokens)];
    }
    return tokens;
  }
  const seen = new Set(tokens);
  return seen.size === n ? tokens : [...seen];
}

function validateToken(token: string): void {
  if (token === "") throw new DOMException("The token provided must not be empty.", "SyntaxError");
  if (hasAsciiWhitespace(token)) {
    throw new DOMException(
      `The token provided ('${token}') contains HTML space characters, which are not valid in tokens.`,
      "InvalidCharacterError",
    );
  }
}

// Web IDL converts all arguments before validating any of them. Reuse the private rest array.
function validateTokens(tokens: string[]): void {
  for (let i = 0; i < tokens.length; i++) tokens[i] = String(tokens[i]);
  for (let i = 0; i < tokens.length; i++) validateToken(tokens[i]);
}

export class DOMTokenList {
  #el: NodeImpl;
  #attr: string;
  #supported: readonly string[] | null;
  /** Attribute value (or classes array for `class`) the cached set was parsed from. */
  #source: string | readonly string[] | null;
  #tokens: readonly string[];

  /** @internal */
  constructor(el: NodeImpl, attributeName: string, supportedTokens: readonly string[] | null = null) {
    this.#el = el;
    this.#attr = attributeName;
    this.#supported = supportedTokens;
    this.#source = null;
    this.#tokens = EMPTY;
    ensureIndexGetters(table, 16);
  }

  /** https://dom.spec.whatwg.org/#concept-dtl-tokens */
  #set(): readonly string[] {
    const el = this.#el;
    if (this.#attr === "class") {
      const classes = classTokens(el);
      if (classes !== this.#source) {
        this.#source = classes;
        this.#tokens = orderedSet(classes);
      }
      return this.#tokens;
    }
    const value = attr(el, this.#attr);
    if (value !== this.#source) {
      this.#source = value;
      this.#tokens = value === null || value === "" ? EMPTY : orderedSet(splitOnAsciiWhitespace(value));
    }
    return this.#tokens;
  }

  /** https://dom.spec.whatwg.org/#concept-dtl-update */
  #update(tokens: readonly string[]): void {
    const el = this.#el;
    if (tokens.length === 0 && attr(el, this.#attr) === null) return;
    const value = tokens.join(" ");
    setAttributeValue(el, this.#attr, value);
    // The serialized set is already unique. Share it with class selectors unless
    // a synchronous custom element reaction replaced the attribute during the write.
    if (this.#attr === "class") {
      if (el.classes !== null || attr(el, "class") !== value) return;
      this.#source = el.classes = tokens;
    } else {
      this.#source = value;
    }
    this.#tokens = tokens;
  }

  get length(): number {
    const n = this.#set().length;
    if (n > table.count) ensureIndexGetters(table, n);
    return n;
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-item */
  item(index: number): string | null {
    const tokens = this.#set();
    const i = Number(index) >>> 0;
    return i < tokens.length ? tokens[i] : null;
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-contains */
  contains(token: string): boolean {
    return this.#set().includes(String(token));
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-add */
  add(...tokens: string[]): void {
    validateTokens(tokens);
    const set = this.#set();
    let added: string[] | undefined;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if ((added ?? set).includes(token)) continue;
      if (added === undefined) added = set.toSpliced(set.length, 0, token);
      else added.push(token);
    }
    this.#update(added ?? set);
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-remove */
  remove(...tokens: string[]): void {
    validateTokens(tokens);
    const set = this.#set();
    if (tokens.length === 1) {
      const index = set.indexOf(tokens[0]);
      this.#update(index < 0 ? set : set.toSpliced(index, 1));
    } else {
      this.#update(set.filter((token) => !tokens.includes(token)));
    }
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-toggle */
  toggle(token: string, force?: boolean): boolean {
    const t = String(token);
    validateToken(t);
    const set = this.#set();
    const index = set.indexOf(t);
    const present = index >= 0;
    if (force !== undefined && Boolean(force) === present) return present;
    this.#update(present ? set.toSpliced(index, 1) : set.toSpliced(set.length, 0, t));
    return !present;
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-replace */
  replace(token: string, newToken: string): boolean {
    const t = String(token);
    const n = String(newToken);
    if (t === "" || n === "") throw new DOMException("The token provided must not be empty.", "SyntaxError");
    validateToken(t);
    validateToken(n);
    const set = this.#set();
    const index = set.indexOf(t);
    if (index < 0) return false;
    // https://infra.spec.whatwg.org/#set-replace
    // Keep the earlier position if both tokens are present.
    const other = set.indexOf(n);
    const out = other < 0 || other === index ? set.slice() : set.toSpliced(Math.max(index, other), 1);
    if (other < 0 || index < other) out[index] = n;
    this.#update(out);
    return true;
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-supports */
  supports(token: string): boolean {
    const supported = this.#supported;
    if (supported === null) {
      throw new TypeError(`'${this.#attr}' attribute has no supported tokens`);
    }
    return supported.includes(String(token).toLowerCase());
  }

  /** https://dom.spec.whatwg.org/#dom-domtokenlist-value */
  get value(): string {
    return attr(this.#el, this.#attr) ?? "";
  }

  set value(value: string) {
    setAttributeValue(this.#el, this.#attr, String(value));
  }

  toString(): string {
    return this.value;
  }

  /** @internal Remove the associated attribute entirely (used by some reflecting setters). */
  _clear(): void {
    removeAttributeByLocalName(this.#el, this.#attr);
  }

  [index: number]: string;
  declare forEach: (callback: (value: string, key: number, parent: DOMTokenList) => void, thisArg?: unknown) => void;
  declare entries: () => ArrayIterator<[number, string]>;
  declare keys: () => ArrayIterator<number>;
  declare values: () => ArrayIterator<string>;
  declare [Symbol.iterator]: () => ArrayIterator<string>;
}

const table = lazyIndexGetterTable(DOMTokenList.prototype, (self, i) => (self as DOMTokenList).item(i) ?? undefined);

defineCollectionIterator(DOMTokenList, Array.prototype.values, true);
