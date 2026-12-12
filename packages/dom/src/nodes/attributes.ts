// Element attribute algorithms over NodeImpl.attrs.
// https://dom.spec.whatwg.org/#concept-element-attribute

import {
  F_ARIA_ATTRS,
  F_ATTR_HOOK,
  F_ATTR_SPARE,
  F_CLASS_ATTR,
  F_CONNECTED,
  F_CONTENTEDITABLE_ATTR,
  F_DATA_ATTRS,
  F_HAS_STYLE_ATTR,
  F_HIDDEN_OR_POPOVER,
  F_HTML,
  F_FORM_ATTR,
  F_INERT_ATTR,
  F_PAST_NAMES,
  F_PARSER_FORM,
  F_ROLE_ATTR,
  F_STYLE_DIRTY,
  F_TABINDEX_ATTR,
} from "./constants.ts";
import type { Document } from "./Document.ts";
import type { Element } from "./Element.ts";
import { AttrRecord, type NodeImpl } from "./NodeImpl.ts";
import { noteInlineStyle } from "../css/inline-count.ts";
import { styleBlindAttribute, styleRecordsCached } from "../css/style-deps.ts";
import { activeObservers, queueAttributeMutationRecord } from "../observers/queue.ts";
import { slotsAttributeChanged } from "./slots.ts";
import { ceReactionsPending, flushCEReactions } from "./create.ts";
import { clearParserAssociation, isListed } from "../html/forms/form-associated.ts";
import { checkNamedOwner } from "../html/forms/past-names.ts";
import {
  $externalFormNames,
  $benign,
  $controlNamesVersion,
  $disabledFieldsetSeen,
  $formAttrSeen,
  $formControlsVersion,
  $ids,
  $labelsVersion,
  $nameBlanked,
  $nameBlankedValue,
  $observed,
  $shadowSeen,
  $style,
  $version,
} from "../keys.ts";
import { T } from "./tags.ts";

/** Connected elements keyed by an attribute value. Allocate a list only when a key is shared. */
export type ElementIndex = Map<string, NodeImpl | NodeImpl[]>;

export function addToElementIndex(index: ElementIndex, key: string, el: NodeImpl): void {
  const entry = index.get(key);
  if (entry === undefined) index.set(key, el);
  else if (Array.isArray(entry)) entry.push(el);
  else index.set(key, [entry, el]);
}

export function removeFromElementIndex(index: ElementIndex, key: string, el: NodeImpl): void {
  const entry = index.get(key);
  if (entry === el) index.delete(key);
  else if (Array.isArray(entry)) {
    const i = entry.indexOf(el);
    if (i !== -1) entry.splice(i, 1);
    if (entry.length === 1) index.set(key, entry[0]);
  }
}

/**
 * https://infra.spec.whatwg.org/#ascii-lowercase, without allocating when the input has no ASCII
 * upper alpha (the common case).
 */
export function asciiLowercase(s: string): string {
  const len = s.length;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    if (c >= 65 && c <= 90) return asciiLowercaseFrom(s, i);
  }
  return s;
}

/** `s` with its first ASCII upper alpha at `start`: everything before it is kept as is. */
function asciiLowercaseFrom(s: string, start: number): string {
  // String.prototype.toLowerCase is Unicode-aware ("Ç" → "ç", U+212A KELVIN SIGN → "k"); the DOM
  // wants ASCII only, so it may only lowercase a string that is ASCII from its first code unit.
  let bits = 0;
  const len = s.length;
  for (let i = 0; i < len; i++) bits |= s.charCodeAt(i);
  if (bits < 0x80) return s.toLowerCase();
  let out = s.slice(0, start);
  for (let i = start; i < len; i++) {
    const c = s.charCodeAt(i);
    out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : s[i];
  }
  return out;
}

/**
 * https://dom.spec.whatwg.org/#valid-attribute-local-name — at least one code point and no
 * ASCII whitespace, U+0000, "/", "=" or ">".
 */
export function isValidAttributeLocalName(name: string): boolean {
  const len = name.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = name.charCodeAt(i);
    if (
      c === 0x20 ||
      c === 0x09 ||
      c === 0x0a ||
      c === 0x0c ||
      c === 0x0d ||
      c === 0x00 ||
      c === 0x2f ||
      c === 0x3d ||
      c === 0x3e
    ) {
      return false;
    }
  }
  return true;
}

/** Flushes a lazily-deferred inline `style` attribute serialization before its value is read. */
export function syncStyleAttribute(el: NodeImpl): void {
  if ((el.flags & F_STYLE_DIRTY) === 0) return;
  (el.node as Element)[$style]!._syncAttribute();
}

/**
 * Fast path for `CSSStyleDeclaration._changed()` when no MutationObserver is active and the
 * element is not a custom element: ensures a `style` attribute record exists, updates
 * `F_HAS_STYLE_ATTR` / `inlineStyleCount` and `Document._version`, and defers serializing the
 * declaration block into `AttrRecord.value` until the attribute is actually read (F_STYLE_DIRTY).
 * The caller (`_changedAfterSync`) handles the common case itself: a non-empty block on an element
 * that already has the attribute only sets F_STYLE_DIRTY and bumps the version.
 */
export function markStyleDirty(el: NodeImpl, nonEmpty: boolean): void {
  const existing = findAttributeByLocalNameRaw(el, "style");
  if (existing === null) addRecord(el, new AttrRecord("style", "", null, null), 0);
  else if (!nonEmpty) existing.value = "";
  const doc = el.doc;
  if (nonEmpty) {
    if ((el.flags & F_HAS_STYLE_ATTR) === 0) noteInlineStyle(doc, 1);
    el.flags |= F_HAS_STYLE_ATTR | F_STYLE_DIRTY;
  } else {
    if ((el.flags & F_HAS_STYLE_ATTR) !== 0) noteInlineStyle(doc, -1);
    el.flags &= ~(F_HAS_STYLE_ATTR | F_STYLE_DIRTY);
  }
  doc[$version]++;
}

/** Raw findAttributeByLocalName without triggering style sync (used by markStyleDirty/_syncAttribute). */
export function findAttributeByLocalNameRaw(el: NodeImpl, localName: string): AttrRecord | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a.localName === localName) {
      const r = a.rare;
      if (r === null || r.ns === null) return a;
    }
  }
  return null;
}

/** https://dom.spec.whatwg.org/#concept-element-attributes-get-by-name (name already normalized). */
export function findAttributeByName(el: NodeImpl, qualifiedName: string): AttrRecord | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  if ((el.flags & F_STYLE_DIRTY) !== 0 && qualifiedName === "style") syncStyleAttribute(el);
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    // Hot loops read the record's fields directly: `rare === null` means no namespace/prefix,
    // so the qualified name is the local name (AttrRecord's getters, without the calls).
    const r = a.rare;
    if ((r === null ? a.localName : r.name) === qualifiedName) return a;
  }
  return null;
}

/** https://dom.spec.whatwg.org/#concept-element-attributes-get-by-namespace */
export function findAttributeByNamespace(el: NodeImpl, ns: string | null, localName: string): AttrRecord | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  if ((el.flags & F_STYLE_DIRTY) !== 0 && ns === null && localName === "style") syncStyleAttribute(el);
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    const r = a.rare;
    if (a.localName === localName && (r === null ? ns === null : r.ns === ns)) return a;
  }
  return null;
}

/** findAttributeByNamespace with the arguments of the `*NS(namespace, localName)` methods ("" or undefined namespace: null). */
export function findAttributeNS(el: NodeImpl, namespace: string | null, localName: string): AttrRecord | null {
  return findAttributeByNamespace(
    el,
    namespace === "" || namespace === undefined ? null : namespace,
    String(localName),
  );
}

interface AttrReadMeta {
  lower: string;
  lowerFlag: number;
  exactFlag: number;
}

// Bounded cache for getAttribute/hasAttribute/removeAttribute: avoids asciiLowercase loops and
// scans when the element's presence-flag bit for aria-*/data-*/role/class/hidden/etc. is unset.
const readAttrNames = new Map<string, AttrReadMeta>();

function readPrefixFlag(name: string): number {
  const flag = prefixFlag(name);
  // `aria-*` and `data-*` prefix flags track `a.localName`, not `a.prefix`, so a prefixed
  // qualified name like `aria-foo:bar` has `localName === "bar"` without setting `F_ARIA_ATTRS`.
  return flag !== 0 && (flag === F_ARIA_ATTRS || flag === F_DATA_ATTRS) && name.includes(":") ? 0 : flag;
}

function getAttrReadMeta(qualifiedName: string): AttrReadMeta {
  let meta = readAttrNames.get(qualifiedName);
  if (meta === undefined) {
    const lower = asciiLowercase(qualifiedName);
    const lowerFlag = readPrefixFlag(lower);
    meta = {
      lower,
      lowerFlag,
      exactFlag: lower === qualifiedName ? lowerFlag : readPrefixFlag(qualifiedName),
    };
    if (readAttrNames.size === 1024) readAttrNames.clear();
    readAttrNames.set(qualifiedName, meta);
  }
  return meta;
}

/** getAttribute(qualifiedName). Lowercases for HTML elements in HTML documents. */
export function getAttribute(el: NodeImpl, qualifiedName: string): string | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  const meta = getAttrReadMeta(qualifiedName);
  const html = (el.flags & F_HTML) !== 0;
  const flag = html ? meta.lowerFlag : meta.exactFlag;
  if (flag !== 0 && (el.flags & flag) === 0) return null;
  const name = html ? meta.lower : qualifiedName;
  if ((el.flags & F_STYLE_DIRTY) !== 0 && name === "style") syncStyleAttribute(el);
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    const r = a.rare;
    if ((r === null ? a.localName : r.name) === name) return a.value;
  }
  return null;
}

/** hasAttribute(qualifiedName). Lowercases for HTML elements in HTML documents; never needs style sync. */
export function hasAttribute(el: NodeImpl, qualifiedName: string): boolean {
  const attrs = el.attrs;
  if (attrs === null) return false;
  const meta = getAttrReadMeta(qualifiedName);
  const html = (el.flags & F_HTML) !== 0;
  const flag = html ? meta.lowerFlag : meta.exactFlag;
  if (flag !== 0 && (el.flags & flag) === 0) return false;
  const name = html ? meta.lower : qualifiedName;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    const r = a.rare;
    if ((r === null ? a.localName : r.name) === name) return true;
  }
  return false;
}

/**
 * The presence bit an attribute local name sets on its element: F_ARIA_ATTRS / F_DATA_ATTRS for
 * names starting with `aria-` / `data-`, F_TABINDEX_ATTR, F_CONTENTEDITABLE_ATTR or F_INERT_ATTR
 * for those names, F_FORM_ATTR / F_ROLE_ATTR for `form` / `role`, else 0.
 */
export function prefixFlag(localName: string): number {
  switch (localName.length) {
    case 4:
      if (localName === "form") return F_FORM_ATTR;
      if (localName === "role") return F_ROLE_ATTR;
      break;
    case 5:
      if (localName === "class") return F_CLASS_ATTR;
      if (localName === "inert") return F_INERT_ATTR;
      break;
    case 6:
      if (localName === "hidden") return F_HIDDEN_OR_POPOVER;
      break;
    case 7:
      if (localName === "popover") return F_HIDDEN_OR_POPOVER;
      break;
    case 8:
      if (localName === "tabindex") return F_TABINDEX_ATTR;
      break;
    case 15:
      if (localName === "contenteditable") return F_CONTENTEDITABLE_ATTR;
      break;
  }
  if (localName.length < 5 || localName.charCodeAt(4) !== 0x2d) return 0;
  const c = localName.charCodeAt(0);
  if (c === 0x61)
    return localName.charCodeAt(1) === 0x72 && localName.charCodeAt(2) === 0x69 && localName.charCodeAt(3) === 0x61
      ? F_ARIA_ATTRS
      : 0;
  if (c === 0x64)
    return localName.charCodeAt(1) === 0x61 && localName.charCodeAt(2) === 0x74 && localName.charCodeAt(3) === 0x61
      ? F_DATA_ATTRS
      : 0;
  return 0;
}

/**
 * Hot-path read for internal callers that pass an already-lowercase, no-namespace name
 * literal (e.g. "role", "aria-label", "type"). Skips normalization.
 */
export function attr(el: NodeImpl, lowerName: string): string | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  if ((el.flags & F_STYLE_DIRTY) !== 0 && lowerName === "style") syncStyleAttribute(el);
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    // Namespace-null match (an unprefixed namespaced attribute has the same qualified name).
    const r = a.rare;
    if (r === null ? a.localName === lowerName : r.ns === null && r.name === lowerName) return a.value;
  }
  return null;
}

/** `attr` for an `aria-*` name: null without a scan when the element has no aria-* attribute (F_ARIA_ATTRS). */
export function ariaAttr(el: NodeImpl, lowerName: string): string | null {
  return (el.flags & F_ARIA_ATTRS) === 0 ? null : attr(el, lowerName);
}

export function hasAttr(el: NodeImpl, lowerName: string): boolean {
  return attr(el, lowerName) !== null;
}

const SP_ID = 1;
const SP_CLASS = 2;
const SP_STYLE = 4;
const SP_NAME = 8;
const SP_FORM = 16;

function specialAttr(name: string): number {
  switch (name) {
    case "id":
      return SP_ID;
    case "class":
      return SP_CLASS;
    case "style":
      return SP_STYLE;
    case "name":
      return SP_NAME;
    case "form":
      return SP_FORM;
    default:
      return 0;
  }
}

interface AttrNameMeta {
  lower: string;
  lowerFlag: number;
  exactFlag: number;
  lowerSpecial: number;
  exactSpecial: number;
}

// Only strings are retained: repeated property setting reuses validated, normalized names and presence flags.
const attributeNames = new Map<string, AttrNameMeta>();

/** setAttribute(qualifiedName, value) — https://dom.spec.whatwg.org/#dom-element-setattribute */
export function setAttribute(el: NodeImpl, qualifiedName: string, value: string): void {
  let meta = attributeNames.get(qualifiedName);
  if (meta === undefined) {
    if (!isValidAttributeLocalName(qualifiedName)) {
      throw new DOMException(`"${qualifiedName}" is not a valid attribute name.`, "InvalidCharacterError");
    }
    const lower = asciiLowercase(qualifiedName);
    const lowerFlag = prefixFlag(lower);
    const lowerSpecial = specialAttr(lower);
    const same = lower === qualifiedName;
    meta = {
      lower,
      lowerFlag,
      exactFlag: same ? lowerFlag : prefixFlag(qualifiedName),
      lowerSpecial,
      exactSpecial: same ? lowerSpecial : specialAttr(qualifiedName),
    };
    if (attributeNames.size === 1024) attributeNames.clear();
    attributeNames.set(qualifiedName, meta);
  }
  const html = (el.flags & F_HTML) !== 0;
  const name = html ? meta.lower : qualifiedName;
  const special = html ? meta.lowerSpecial : meta.exactSpecial;
  const attrs = el.attrs;
  let existing: AttrRecord | null = null;
  if (attrs !== null) {
    if (special === SP_STYLE && (el.flags & F_STYLE_DIRTY) !== 0) syncStyleAttribute(el);
    for (let i = 0; i < attrs.length; i++) {
      const a = attrs[i];
      const r = a.rare;
      if ((r === null ? a.localName : r.name) === name) {
        existing = a;
        break;
      }
    }
  }
  if (existing === null) {
    const flag = html ? meta.lowerFlag : meta.exactFlag;
    // Fast append path for plain / class attributes with no observers, slots, or element hooks.
    if (
      (special === 0 || special === SP_CLASS) &&
      (activeObservers === 0 || !el.doc[$observed]) &&
      !el.doc[$shadowSeen] &&
      (el.flags & F_ATTR_HOOK) === 0 &&
      !ceReactionsPending
    ) {
      addRecord(el, new AttrRecord(name, value, null, null), flag);
      const doc = el.doc;
      if (special === SP_CLASS) {
        el.classes = null;
        doc[$version]++;
      } else {
        doc[$version]++;
        if (styleRecordsCached && styleBlindAttribute(doc, name)) doc[$benign]++;
      }
      return;
    }
    appendAttributeWithFlag(el, new AttrRecord(name, value, null, null), flag);
    return;
  }
  // Fast update path for plain / class attributes with no namespace, observers, slots, or element hooks.
  if (
    existing.rare === null &&
    (special === 0 || special === SP_CLASS) &&
    (activeObservers === 0 || !el.doc[$observed]) &&
    !el.doc[$shadowSeen] &&
    (el.flags & F_ATTR_HOOK) === 0 &&
    !ceReactionsPending
  ) {
    existing.value = value;
    if (special === SP_CLASS) {
      el.classes = null;
      el.doc[$version]++;
    } else {
      const doc = el.doc;
      doc[$version]++;
      if (styleRecordsCached && styleBlindAttribute(doc, name)) doc[$benign]++;
    }
    return;
  }
  changeAttribute(el, existing, value);
}

/** https://dom.spec.whatwg.org/#concept-element-attributes-change */
export function changeAttribute(el: NodeImpl, a: AttrRecord, value: string): void {
  // `a` may have been reached without a lookup (an Attr node's value setter): its old value is
  // read here. Not `a.rare === null`: the style record has a `rare` once it has an Attr node.
  if ((el.flags & F_STYLE_DIRTY) !== 0 && a.localName === "style") syncStyleAttribute(el);
  const oldValue = a.value;
  a.value = value;
  handleAttributeChanges(el, a, oldValue, value);
}

/**
 * Small attribute lists are allocated at their exact size. V8 gives a growing array ~16 slots
 * of slack (a one-attribute list cost 184 B instead of 56 B, two attributes 200 B instead of
 * 64 B), and most elements carry 1–4 attributes, so appending copies into a new exact-length
 * array (~7 ns; `concat` was ~48 ns). Every list is created with `new Array(n)` (as cloning
 * does) so all of them share one elements kind and the read loops stay monomorphic. For
 * larger controls, reserve one slot per copy. A removal also frees one slot for a push.
 * At 16 attributes switch to push for all further appends.
 */
function addRecord(el: NodeImpl, a: AttrRecord, flag = prefixFlag(a.localName)): void {
  if (flag !== 0) {
    el.flags |= flag;
    if (flag === F_FORM_ATTR) el.doc[$formAttrSeen] = true;
  }
  if (el.tag === T.fieldset && a.localName === "disabled" && (a.rare === null || a.rare.ns === null)) {
    el.doc[$disabledFieldsetSeen] = true;
  }
  const attrs = el.attrs;
  if (attrs === null) {
    const list: AttrRecord[] = new Array(1);
    list[0] = a;
    el.attrs = list;
    return;
  }
  const n = attrs.length;
  if (n >= 16 || (el.flags & F_ATTR_SPARE) !== 0) {
    el.flags &= ~F_ATTR_SPARE;
    attrs.push(a);
    return;
  }
  if (n >= 6) return growAttributeList(el, attrs, a);
  const next: AttrRecord[] = new Array(n + 1);
  for (let i = 0; i < n; i++) next[i] = attrs[i];
  next[n] = a;
  el.attrs = next;
}

// Leave small lists exact-sized, including buttons toggling optional attributes.
// Populate the extra slot before pop so it cannot read through Array.prototype.
function growAttributeList(el: NodeImpl, attrs: AttrRecord[], a: AttrRecord): void {
  const n = attrs.length;
  const next: AttrRecord[] = new Array(n + 2);
  for (let i = 0; i < n; i++) next[i] = attrs[i];
  next[n] = a;
  next[n + 1] = a;
  next.pop();
  el.flags |= F_ATTR_SPARE;
  el.attrs = next;
}

function appendAttributeWithFlag(el: NodeImpl, a: AttrRecord, flag: number): void {
  addRecord(el, a, flag);
  handleAttributeChanges(el, a, null, a.value);
}

/** https://dom.spec.whatwg.org/#concept-element-attributes-append */
export function appendAttribute(el: NodeImpl, a: AttrRecord): void {
  addRecord(el, a);
  handleAttributeChanges(el, a, null, a.value);
}

/**
 * https://dom.spec.whatwg.org/#concept-element-attributes-remove
 *
 * Close the gap in place, checking in the same pass for another attribute sharing the
 * removed name's presence flag. Removing the last attribute returns to `attrs === null`.
 */
export function removeAttributeRecord(el: NodeImpl, a: AttrRecord): void {
  // As in changeAttribute: removeAttributeNode(attr) gets here without a lookup, and the detached
  // Attr keeps the record's value.
  if ((el.flags & F_STYLE_DIRTY) !== 0 && a.localName === "style") syncStyleAttribute(el);
  const attrs = el.attrs!;
  const n = attrs.length;
  const flag = prefixFlag(a.localName);
  if (n === 1) {
    el.attrs = null;
    el.flags &= ~(flag | F_ATTR_SPARE);
  } else {
    let still = false;
    for (let i = 0, j = 0; i < n; i++) {
      const r = attrs[i];
      if (r === a) continue;
      if (j !== i) attrs[j] = r;
      j++;
      if (flag !== 0 && !still && prefixFlag(r.localName) === flag) still = true;
    }
    attrs.pop();
    el.flags |= F_ATTR_SPARE;
    if (flag !== 0 && !still) el.flags &= ~flag;
  }
  // A materialized Attr node keeps its value but loses its element.
  if (a.rare !== null && a.rare.attr !== null) a.rare.attr._detach();
  handleAttributeChanges(el, a, a.value, null);
}

/** removeAttribute(qualifiedName) */
export function removeAttribute(el: NodeImpl, qualifiedName: string): AttrRecord | null {
  if (el.attrs === null) return null;
  const meta = getAttrReadMeta(qualifiedName);
  const html = (el.flags & F_HTML) !== 0;
  const flag = html ? meta.lowerFlag : meta.exactFlag;
  if (flag !== 0 && (el.flags & flag) === 0) return null;
  const name = html ? meta.lower : qualifiedName;
  const a = findAttributeByName(el, name);
  if (a !== null) removeAttributeRecord(el, a);
  return a;
}

/**
 * https://dom.spec.whatwg.org/#concept-element-attributes-get-by-namespace with a null
 * namespace: the record behind reflected IDL attributes (html/reflect.ts `contentAttr` reads the
 * value the same way).
 */
export function findAttributeByLocalName(el: NodeImpl, localName: string): AttrRecord | null {
  const attrs = el.attrs;
  if (attrs === null) return null;
  if ((el.flags & F_STYLE_DIRTY) !== 0 && localName === "style") syncStyleAttribute(el);
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a.localName === localName) {
      const r = a.rare;
      if (r === null || r.ns === null) return a;
    }
  }
  return null;
}

/**
 * https://dom.spec.whatwg.org/#concept-element-attributes-set-value with a null namespace and
 * prefix: what reflected IDL setters (`el.name = ...`, `el.id = ...`) do. Unlike `setAttribute`
 * it matches by namespace and local name, so a namespaced attribute with the same local name is
 * left alone (as in jsdom), and the name needs neither validation nor lowercasing.
 */
export function setAttributeValue(el: NodeImpl, localName: string, value: string, flag?: number): void {
  const existing = findAttributeByLocalName(el, localName);
  if (existing === null) {
    const f = flag ?? prefixFlag(localName);
    const special = specialAttr(localName);
    if (
      (special === 0 || special === SP_CLASS) &&
      (activeObservers === 0 || !el.doc[$observed]) &&
      !el.doc[$shadowSeen] &&
      (el.flags & F_ATTR_HOOK) === 0 &&
      !ceReactionsPending
    ) {
      addRecord(el, new AttrRecord(localName, value, null, null), f);
      const doc = el.doc;
      if (special === SP_CLASS) {
        el.classes = null;
        doc[$version]++;
      } else {
        doc[$version]++;
        if (styleRecordsCached && styleBlindAttribute(doc, localName)) doc[$benign]++;
      }
      return;
    }
    appendAttributeWithFlag(el, new AttrRecord(localName, value, null, null), f);
  } else {
    changeAttribute(el, existing, value);
  }
}

/** https://dom.spec.whatwg.org/#concept-element-attributes-remove-by-namespace with a null namespace. */
export function removeAttributeByLocalName(el: NodeImpl, localName: string): void {
  const a = findAttributeByLocalName(el, localName);
  if (a !== null) removeAttributeRecord(el, a);
}

/**
 * https://dom.spec.whatwg.org/#handle-attribute-changes plus this implementation's core
 * attribute bookkeeping (id index, class token cache, style flag, document version).
 */
export function handleAttributeChanges(
  el: NodeImpl,
  a: AttrRecord,
  oldValue: string | null,
  newValue: string | null,
): void {
  const r = a.rare;
  const ns = r === null ? null : r.ns;
  if (activeObservers !== 0 && el.doc[$observed]) queueAttributeMutationRecord(el, a.localName, ns, oldValue);
  if (ns === null) {
    // Same-value rewrites (React's `input.type = "text"` on every update) run the core steps too:
    // skipping them on `oldValue === newValue` cost 1.5–2 ns on every changed-value write, which
    // React does far more often, for 1–3 ns saved here.
    coreAttributeSteps(el, a.localName, oldValue, newValue);
    if (el.doc[$shadowSeen]) slotsAttributeChanged(el, a.localName, oldValue, newValue);
  }
  if ((el.flags & F_ATTR_HOOK) !== 0) {
    (el.node as Element)._attributeChangedSteps(a.localName, oldValue, newValue, ns);
  }
  const doc = el.doc;
  doc[$version]++;
  // Computed styles survive a change no style rule can see (css/style-deps.ts).
  if (styleRecordsCached && ns === null && styleBlindAttribute(doc, a.localName)) doc[$benign]++;
  if (ceReactionsPending) flushCEReactions(); // custom element reactions (html agent; see create.ts)
}

/**
 * An `id` or `name` changed: a form's index of its controls by name is stale
 * (html/forms/collections.ts namedControl, stamped with Document[$controlNamesVersion]).
 *
 * One change does not count. react-dom's updateInput sets an input's `name` to "" and back to
 * what it was on every update (to take a radio out of its group while it writes `checked`), so
 * a `name` set to "" is only remembered, and setting the same element's name back cancels it.
 * Anything else in between, a lookup included (`flushBlankedName`), makes it count.
 */
function noteNameChange(el: NodeImpl, localName: string, oldValue: string | null, newValue: string | null): void {
  const doc = el.doc;
  const blanked = doc[$nameBlanked];
  if (blanked !== null) {
    doc[$nameBlanked] = null;
    if (blanked === el && localName === "name" && oldValue === "" && newValue === doc[$nameBlankedValue]) return;
  } else if (localName === "name" && newValue === "" && oldValue !== null) {
    doc[$nameBlanked] = el;
    doc[$nameBlankedValue] = oldValue;
    return;
  }
  doc[$controlNamesVersion]++;
}

/** A name set to "" is in effect for whoever looks now: count it (see noteNameChange). */
export function flushBlankedName(doc: Document): void {
  if (doc[$nameBlanked] !== null) {
    doc[$nameBlanked] = null;
    doc[$controlNamesVersion]++;
  }
}

function coreAttributeSteps(el: NodeImpl, localName: string, oldValue: string | null, value: string | null): void {
  switch (localName) {
    case "id": {
      const doc = el.doc;
      if ((el.flags & F_CONNECTED) !== 0 && doc[$ids] !== null) {
        if (el.id !== "") doc._idRemove(el);
        el.id = value ?? "";
        if (el.id !== "") doc._idAdd(el);
      } else {
        el.id = value ?? "";
      }
      if (oldValue !== value) {
        doc[$labelsVersion]++;
        noteNameChange(el, localName, oldValue, value);
        if (doc[$formAttrSeen]) {
          doc[$formControlsVersion]++;
          const external = doc[$externalFormNames];
          if (external !== undefined) {
            if (oldValue) external.check(oldValue);
            if (value) external.check(value);
          }
        }
      }
      break;
    }
    case "class":
      el.classes = null;
      break;
    case "style":
      el.flags &= ~F_STYLE_DIRTY;
      if (value === null || value === "") {
        if ((el.flags & F_HAS_STYLE_ATTR) !== 0) noteInlineStyle(el.doc, -1);
        el.flags &= ~F_HAS_STYLE_ATTR;
      } else {
        if ((el.flags & F_HAS_STYLE_ATTR) === 0) noteInlineStyle(el.doc, 1);
        el.flags |= F_HAS_STYLE_ATTR;
      }
      (el.node as Element)[$style]?._attributeChanged(value);
      break;
    case "name":
      if (oldValue !== value) noteNameChange(el, localName, oldValue, value);
      break;
    case "form":
      if (oldValue !== value) {
        el.doc[$formControlsVersion]++;
        if ((el.flags & F_PARSER_FORM) !== 0 && isListed(el)) clearParserAssociation(el);
        if ((el.flags & F_PAST_NAMES) !== 0) checkNamedOwner(el);
      }
      break;
  }
}

/**
 * Parser/clone fast path: append an attribute to a DETACHED element without mutation
 * records, hooks or version bumps, but with core bookkeeping (id mirror, style flag).
 * The caller guarantees no attribute with this name exists yet.
 */
export function appendAttributeDetached(
  el: NodeImpl,
  localName: string,
  value: string,
  ns: string | null,
  prefix: string | null,
): void {
  addRecord(el, new AttrRecord(localName, value, ns, prefix));
  if (ns === null) {
    if (localName === "id") el.id = value;
    else if (localName === "style" && value !== "" && (el.flags & F_HAS_STYLE_ATTR) === 0) {
      el.flags |= F_HAS_STYLE_ATTR;
      noteInlineStyle(el.doc, 1);
    }
  }
}

/**
 * The attribute change steps for a null-namespace attribute the parser set through a bulk path
 * above, which skips them. The parser appends attributes with the DOM's "append an attribute"
 * (https://html.spec.whatwg.org/#create-an-element-for-the-token step 25), so element hooks
 * that act on a parsed value (`<details open>` queues its toggle event) run here.
 */
export function parsedAttributeSteps(el: NodeImpl, localName: string): void {
  const a = findAttributeByLocalName(el, localName);
  if (a !== null) (el.node as Element)._attributeChangedSteps(localName, null, a.value, null);
}

/**
 * Parser bulk fast path with precomputed tokenizer attribute ids & prefix flags: avoids
 * `prefixFlag()` and string comparisons for interned HTML attributes.
 */
export function setParsedAttributesDetached(
  el: NodeImpl,
  names: string[],
  values: string[],
  attrIds: number[],
  attrFlags: Uint32Array,
  idAttrId: number,
  styleAttrId: number,
  disabledAttrId: number,
  count: number,
): void {
  const list: AttrRecord[] = new Array(count);
  let flags = el.flags;
  let formAttr = false;
  for (let i = 0; i < count; i++) {
    const localName = names[i];
    const value = values[i];
    list[i] = new AttrRecord(localName, value, null, null);
    const aid = attrIds[i];
    const flag = aid !== 0 ? attrFlags[aid] : prefixFlag(localName);
    if (flag !== 0) {
      flags |= flag;
      if (flag === F_FORM_ATTR) formAttr = true;
    }
    if (aid === idAttrId) {
      el.id = value;
    } else if (aid === styleAttrId) {
      if (value !== "" && (flags & F_HAS_STYLE_ATTR) === 0) {
        flags |= F_HAS_STYLE_ATTR;
        noteInlineStyle(el.doc, 1);
      }
    } else if (aid === disabledAttrId && el.tag === T.fieldset) {
      el.doc[$disabledFieldsetSeen] = true;
    }
  }
  el.flags = flags;
  if (formAttr) el.doc[$formAttrSeen] = true;
  el.attrs = list;
}

/**
 * Parser bulk fast path: populate `count` null-namespace attributes on a freshly created
 * detached element in one exact-length array allocation (avoids O(count^2) copies in `addRecord`).
 */
export function setAttributesDetached(el: NodeImpl, names: string[], values: string[], count: number): void {
  const list: AttrRecord[] = new Array(count);
  let flags = el.flags;
  let formAttr = false;
  for (let i = 0; i < count; i++) {
    const localName = names[i];
    const value = values[i];
    list[i] = new AttrRecord(localName, value, null, null);
    const flag = prefixFlag(localName);
    if (flag !== 0) {
      flags |= flag;
      if (flag === F_FORM_ATTR) formAttr = true;
    }
    if (localName === "id") el.id = value;
    else if (localName === "style" && value !== "" && (flags & F_HAS_STYLE_ATTR) === 0) {
      flags |= F_HAS_STYLE_ATTR;
      noteInlineStyle(el.doc, 1);
    } else if (el.tag === T.fieldset && localName === "disabled") {
      el.doc[$disabledFieldsetSeen] = true;
    }
  }
  el.flags = flags;
  if (formAttr) el.doc[$formAttrSeen] = true;
  el.attrs = list;
}

const EMPTY: readonly string[] = [];
// Only strings are retained: Tailwind/utility-class components repeat identical 10-25 class strings across many elements.
const classTokenCache = new Map<string, readonly string[]>();

/** Class attribute split on ASCII whitespace, cached until the class attribute changes. */
export function classTokens(el: NodeImpl): readonly string[] {
  if ((el.flags & F_CLASS_ATTR) === 0) return EMPTY;
  let c = el.classes;
  if (c !== null) return c;
  const value = attr(el, "class");
  if (value === null || value === "") {
    c = EMPTY;
  } else {
    c = classTokensFromValue(value);
  }
  el.classes = c;
  return c;
}

export function classTokensFromValue(value: string): readonly string[] {
  let cached = classTokenCache.get(value);
  if (cached === undefined) {
    cached = splitOnAsciiWhitespace(value);
    if (classTokenCache.size >= 2048) classTokenCache.clear();
    classTokenCache.set(value, cached);
  }
  return cached;
}

/** https://infra.spec.whatwg.org/#split-on-ascii-whitespace (ordered set semantics NOT applied). */
export function splitOnAsciiWhitespace(s: string): string[] {
  const out: string[] = [];
  const len = s.length;
  let i = 0;
  while (i < len) {
    while (i < len && isAsciiWhitespace(s.charCodeAt(i))) i++;
    if (i >= len) break;
    const start = i;
    while (i < len && !isAsciiWhitespace(s.charCodeAt(i))) i++;
    // A single class is common. A one-element literal keeps the cached token list at its exact size.
    if (start === 0 && i === len) return [s];
    out.push(s.slice(start, i));
  }
  return out;
}

export function isAsciiWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d;
}
