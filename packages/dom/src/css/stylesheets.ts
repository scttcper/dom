// Per-document style sheet bookkeeping: which sheets apply to the document and to each shadow
// root (owner sheets from <style>/<link> in tree order, then adopted sheets), the live
// `document.styleSheets` list, `adoptedStyleSheets`, and the hooks src/html calls when
// <style>/<link> elements change.
// https://drafts.csswg.org/cssom/#css-style-sheet-collections
// https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets
// https://html.spec.whatwg.org/#update-a-style-block

import type { Document } from "../nodes/Document.ts";
import type { Element } from "../nodes/Element.ts";
import type { NodeImpl } from "../nodes/NodeImpl.ts";
import { DOCUMENT_NODE, F_SHADOW_ROOT } from "../nodes/constants.ts";
import { compareTreeOrder, treeRoot } from "../nodes/traverse.ts";
import { CSSStyleSheet, StyleSheetList } from "./cssom.ts";
import { ShadowAttributeNames, type ShadowAttributeUses } from "./style-deps.ts";
import type { RuleIndex } from "./cascade.ts";
import {
  $constructed,
  $css,
  $doc,
  $exposed,
  $impl,
  $ownerNode,
  $styleVersion,
  $templateContentsOwner,
} from "../keys.ts";

/** Style sheets of one tree (a document or a shadow root). */
export class RootStyles {
  declare root: NodeImpl;
  /** Owner sheets (<style>, <link>) in tree order. */
  declare owners: CSSStyleSheet[];
  declare ownerNodes: NodeImpl[];
  /** Adopted sheets in cascade order. The public array view observes writes to this array. */
  declare adopted: CSSStyleSheet[];
  /** The array view returned to script, allocated on the first read. */
  declare adoptedView: CSSStyleSheet[] | null;
  declare list: StyleSheetList | null;
  /** Listed in its document's DocCSS.shadows index. */
  declare indexed: boolean;
  /** The weak reference the document's RootRefs hold (created on first use). */
  declare ref: WeakRef<RootStyles> | null;
  /** Rule index cache (built by cascade.ts). */
  declare index: RuleIndex | null;

  constructor(root: NodeImpl) {
    this.root = root;
    this.owners = [];
    this.ownerNodes = [];
    this.adopted = [];
    this.adoptedView = null;
    this.list = null;
    this.indexed = false;
    this.ref = null;
    this.index = null;
  }

  discardIndex(): void {
    const index = this.index;
    if (index === null) return;
    this.index = null;
    const shared = index.shared;
    if (shared !== null) {
      if (--shared.roots !== 0) return;
      shared.index = null;
    }
    const names = index.attributeNames;
    if (names instanceof ShadowAttributeNames) names.release();
  }

  /** This tree's sheet list is about to differ from the other roots': only an index of its own can follow it. */
  unshareIndex(): void {
    const shared = this.index?.shared ?? null;
    if (shared === null) return;
    if (shared.roots !== 1) return this.discardIndex();
    shared.index = null;
    this.index!.shared = null;
  }

  hasSheets(): boolean {
    return this.owners.length + this.adopted.length !== 0;
  }
}

/**
 * Weak references to shadow roots' RootStyles. Collected entries are pruned whenever the set
 * doubles since the last prune (amortized O(1) per add), so a document that sees thousands of
 * short-lived shadow roots keeps a small index. Walkers deref each entry and delete the collected.
 */
export class RootRefs {
  declare readonly refs: Set<WeakRef<RootStyles>>;
  declare pruneAt: number;

  constructor() {
    this.refs = new Set();
    this.pruneAt = 64;
  }

  add(rs: RootStyles): void {
    const refs = this.refs;
    refs.add((rs.ref ??= new WeakRef(rs)));
    if (refs.size < this.pruneAt) return;
    for (const ref of refs) if (ref.deref() === undefined) refs.delete(ref);
    this.pruneAt = Math.max(64, refs.size * 2);
  }

  delete(rs: RootStyles): void {
    if (rs.ref !== null) this.refs.delete(rs.ref);
  }
}

/**
 * The rule index of every shadow root in a document that has the same adopted sheets and no
 * others. Each root's RuleIndex leads here, so it lives as long as one of those roots uses it.
 */
export class SharedIndex {
  /** Null once no root uses it: a WeakRef keeps its target until the job ends, which should not keep the rules. */
  declare index: RuleIndex | null;
  /** Roots that took the index and have not discarded it. Collected roots stay counted. */
  declare roots: number;

  constructor(index: RuleIndex) {
    this.index = index;
    this.roots = 1;
  }
}

/** A list of adopted sheets, reached from the empty one by a step per sheet. Keeps neither sheets nor indexes alive. */
export class AdoptedList {
  declare longer: WeakMap<CSSStyleSheet, AdoptedList> | null;
  declare shared: WeakRef<SharedIndex> | null;

  constructor() {
    this.longer = null;
    this.shared = null;
  }

  followedBy(sheet: CSSStyleSheet): AdoptedList {
    const longer = (this.longer ??= new WeakMap());
    let list = longer.get(sheet);
    if (list === undefined) longer.set(sheet, (list = new AdoptedList()));
    return list;
  }
}

/** Document-wide CSS state, hung on `Document._css`. */
export class DocCSS {
  declare doc: Document;
  declare main: RootStyles;
  /**
   * Shadow roots with active sheets. Each root owns its RootStyles and can be collected
   * with its host. Empty roots leave this index when their last sheet is removed.
   */
  declare shadows: RootRefs | null;
  shadowAttributeUses: ShadowAttributeUses | null = null;
  /** The empty list, from which the shadow roots' adopted lists are found. */
  readonly adoptedLists: AdoptedList = new AdoptedList();
  /** Custom property names registered via CSS.registerProperty() on this document. */
  registeredProperties: Set<string> | null = null;
  /** Viewport the rule index was last validated against. */
  declare envWidth: number;
  declare envHeight: number;
  declare envDpr: number;
  /** Cache for hasAuthorStyles(): (version, styleVersion) → result. */
  declare authorVersion: number;
  declare authorStyleVersion: number;
  declare authorResult: boolean;
  /** Cache for non-volatile root font-size (rem unit resolution): (stamp, styleVersion) → px. */
  declare rootFsStamp: number;
  declare rootFsStyleVersion: number;
  declare rootFsValue: number;

  constructor(doc: Document) {
    this.doc = doc;
    this.main = new RootStyles(doc[$impl]);
    this.shadows = null;
    this.envWidth = -1;
    this.envHeight = -1;
    this.envDpr = -1;
    this.authorVersion = -1;
    this.authorStyleVersion = -1;
    this.authorResult = false;
    this.rootFsStamp = -1;
    this.rootFsStyleVersion = -1;
    this.rootFsValue = 16;
  }

  /** A shadow tree moved to a different node document. Its constructor-bound sheets stay behind. */
  adoptShadowRoot(root: NodeImpl): void {
    const rs = shadowStyles.get(root);
    if (rs === undefined || !rs.hasSheets()) return;
    rs.discardIndex();
    this.shadows?.delete(rs);
    rs.indexed = false;
    const doc = root.doc;
    // A template's inert contents and their host document share the adopted sheets on transfer.
    if (this.doc[$templateContentsOwner] !== doc && doc[$templateContentsOwner] !== this.doc) {
      if (!Reflect.set(rs.adopted, "length", 0)) {
        rs.adopted = [];
        rs.adoptedView = null;
      }
    } else {
      // A carried sheet still belongs to its constructor document. Its edits must reach this root too.
      for (const sheet of rs.adopted) {
        if (!(sheet instanceof CSSStyleSheet) || sheet[$doc] === doc) continue;
        templateAdopters ??= new WeakMap();
        let roots = templateAdopters.get(sheet);
        if (roots === undefined) templateAdopters.set(sheet, (roots = new RootRefs()));
        roots.add(rs);
      }
    }
    for (const sheet of rs.owners) sheet[$doc] = doc;
    syncShadowRegistration(rs);
    this.doc[$styleVersion]++;
    doc[$styleVersion]++;
  }
}

export function docCSS(doc: Document): DocCSS {
  let c = doc[$css] as DocCSS | null;
  if (c === null) doc[$css] = c = new DocCSS(doc);
  return c;
}

export function existingDocCSS(doc: Document): DocCSS | null {
  return doc[$css] as DocCSS | null;
}

/** Each shadow root's RootStyles, owned by the shadow root (collected with it). */
const shadowStyles = new WeakMap<NodeImpl, RootStyles>();

/** RootStyles for a tree root (document or shadow root impl), created on demand. */
export function rootStylesFor(root: NodeImpl, create: boolean): RootStyles | null {
  const doc = root.doc;
  const css = create ? docCSS(doc) : existingDocCSS(doc);
  if (css === null) return null;
  if (root.type === DOCUMENT_NODE) return css.main;
  let s = shadowStyles.get(root) ?? null;
  if (create && s === null) shadowStyles.set(root, (s = new RootStyles(root)));
  return s;
}

/** Only trees with sheets need to be visited for document-wide style checks. */
function syncShadowRegistration(rs: RootStyles): void {
  if (rs.root.type === DOCUMENT_NODE) return;
  const hasSheets = rs.hasSheets();
  if (rs.indexed === hasSheets) return;
  const css = docCSS(rs.root.doc);
  if (hasSheets) (css.shadows ??= new RootRefs()).add(rs);
  else css.shadows?.delete(rs);
  rs.indexed = hasSheets;
}

/** The tree each registered owner sheet belongs to (its owner may have moved since). */
const sheetRoots = new WeakMap<CSSStyleSheet, RootStyles>();

/** Shadow roots using a constructed sheet across a template contents boundary. */
let templateAdopters: WeakMap<CSSStyleSheet, RootRefs> | undefined;

export function sheetChanged(sheet: CSSStyleSheet): void {
  const doc = sheet[$doc];
  if (doc !== null) doc[$styleVersion]++;
  const roots = templateAdopters?.get(sheet);
  if (roots === undefined) return;
  for (const ref of roots.refs) {
    const rs = ref.deref();
    if (rs === undefined || rs.root.doc === doc || !rs.adopted.includes(sheet)) roots.refs.delete(ref);
    else {
      rs.discardIndex();
      rs.root.doc[$styleVersion]++;
    }
  }
  if (roots.refs.size === 0) templateAdopters!.delete(sheet);
}

/** A rule index holds the CSS rules it matched. Release deleted rules before another style read. */
export function discardSheetRuleIndexes(sheet: CSSStyleSheet): void {
  if (!sheet[$constructed]) {
    const rs = sheetRoots.get(sheet);
    if (rs !== undefined) rs.discardIndex();
    return;
  }
  const doc = sheet[$doc];
  const css = doc === null ? null : existingDocCSS(doc);
  if (css === null) return;
  if (css.main.index !== null && css.main.adopted.includes(sheet)) css.main.discardIndex();
  if (css.shadows === null) return;
  for (const ref of css.shadows.refs) {
    const rs = ref.deref();
    if (rs === undefined) css.shadows.refs.delete(ref);
    else if (rs.index !== null && rs.adopted.includes(sheet)) rs.discardIndex();
  }
}

/** Is `top` a tree root whose sheets apply (a document, or a shadow root)? */
function isStyleRoot(top: NodeImpl): boolean {
  return top.type === DOCUMENT_NODE || (top.flags & F_SHADOW_ROOT) !== 0;
}

function syncList(rs: RootStyles): void {
  rs.list?._set(rs.owners.slice());
}

// --- hooks for src/html ------------------------------------------------------------------------

/** Registers a new owner sheet (from a connected <style>/<link>) with its tree. */
export function registerOwnerSheet(owner: NodeImpl, sheet: CSSStyleSheet): void {
  const top = treeRoot(owner);
  if (!isStyleRoot(top)) return;
  const rs = rootStylesFor(top, true)!;
  rs.unshareIndex();
  // Find the insertion point; appends at the end are the common case (emotion, styled-components).
  let i = rs.ownerNodes.length;
  while (i > 0 && compareTreeOrder(rs.ownerNodes[i - 1], owner) > 0) i--;
  rs.ownerNodes.splice(i, 0, owner);
  rs.owners.splice(i, 0, sheet);
  if (rs.list !== null) sheet[$exposed] = true;
  sheetRoots.set(sheet, rs);
  syncShadowRegistration(rs);
  syncList(rs);
  owner.doc[$styleVersion]++;
}

/** Removes an owner sheet (element disconnected, emptied or retyped). */
export function unregisterOwnerSheet(owner: NodeImpl, sheet: CSSStyleSheet): void {
  const css = existingDocCSS(owner.doc);
  const rs = sheetRoots.get(sheet);
  if (css !== null && rs !== undefined) {
    const i = rs.owners.indexOf(sheet);
    if (i !== -1) {
      rs.discardIndex();
      rs.owners.splice(i, 1);
      rs.ownerNodes.splice(i, 1);
      syncList(rs);
    }
    sheetRoots.delete(sheet);
    syncShadowRegistration(rs);
  }
  sheet[$ownerNode] = null;
  owner.doc[$styleVersion]++;
}

/** `styleSheetHooks.createSheet` — https://html.spec.whatwg.org/#update-a-style-block step 6 */
export function createOwnerSheet(owner: NodeImpl, text: string, media: string): CSSStyleSheet {
  const sheet = CSSStyleSheet._forOwner(owner.node as Element, text, media, null);
  registerOwnerSheet(owner, sheet);
  return sheet;
}

/** `styleSheetHooks.createLinkSheet` — an empty sheet (nothing is fetched). */
export function createLinkSheet(owner: NodeImpl, href: string, media: string): CSSStyleSheet {
  const sheet = CSSStyleSheet._forOwner(owner.node as Element, "", media, href);
  registerOwnerSheet(owner, sheet);
  return sheet;
}

/** `styleSheetHooks.removeSheet` */
export function removeOwnerSheet(owner: NodeImpl, sheet: object): void {
  if (sheet instanceof CSSStyleSheet) unregisterOwnerSheet(owner, sheet);
}

/** `styleSheetHooks.appendSheetText`: incremental append for an unobserved <style> sheet. */
export function appendOwnerSheetText(_owner: NodeImpl, sheet: object, chunk: string): boolean {
  if (!(sheet instanceof CSSStyleSheet)) return false;
  const rs = sheetRoots.get(sheet);
  if (rs === undefined || rs.list !== null) return false;
  return sheet._appendChunk(chunk);
}

// --- public collections ------------------------------------------------------------------------

/** https://drafts.csswg.org/cssom/#dom-documentorshadowroot-stylesheets */
export function styleSheetsOf(root: NodeImpl): StyleSheetList {
  const rs = rootStylesFor(root, true)!;
  if (rs.list === null) {
    for (let i = 0; i < rs.owners.length; i++) rs.owners[i][$exposed] = true;
    rs.list = new StyleSheetList();
    syncList(rs);
  }
  return rs.list;
}

/** A held array may outlive its root. Only writes to the currently adopted array affect styles. */
class AdoptedSheetChanges extends WeakRef<RootStyles> implements ProxyHandler<CSSStyleSheet[]> {
  defineProperty(sheets: CSSStyleSheet[], key: PropertyKey, descriptor: PropertyDescriptor): boolean {
    const rs = this.deref();
    if (rs === undefined || rs.adopted !== sheets) return Reflect.defineProperty(sheets, key, descriptor);
    const oldLength = sheets.length;
    if (isSheetIndex(key)) {
      if ("get" in descriptor || "set" in descriptor) return false;
      if (!("value" in descriptor) && Object.hasOwn(sheets, key))
        return Reflect.defineProperty(sheets, key, descriptor);
      const sheet = validateAdoptedSheet(descriptor.value, rs.root.doc);
      if (!Reflect.defineProperty(sheets, key, descriptor)) return false;
      if (sheet[$doc] === null) sheet[$doc] = rs.root.doc;
      adoptedSheetsChanged(rs, Number(key) < oldLength);
      return true;
    }
    const ok = Reflect.defineProperty(sheets, key, descriptor);
    // A failed truncation can still remove entries above a non-configurable index.
    if (key === "length" && sheets.length !== oldLength) adoptedSheetsChanged(rs, sheets.length < oldLength);
    return ok;
  }

  deleteProperty(sheets: CSSStyleSheet[], key: PropertyKey): boolean {
    const ok = Reflect.deleteProperty(sheets, key);
    if (ok && isSheetIndex(key)) {
      const rs = this.deref();
      if (rs !== undefined && rs.adopted === sheets) adoptedSheetsChanged(rs, true);
    }
    return ok;
  }
}

function adoptedSheetsChanged(rs: RootStyles, removed: boolean): void {
  if (removed) rs.discardIndex();
  else rs.unshareIndex();
  syncShadowRegistration(rs);
  rs.root.doc[$styleVersion]++;
}

function isSheetIndex(key: PropertyKey): boolean {
  if (typeof key !== "string") return false;
  const index = Number(key) >>> 0;
  return index !== 0xffffffff && String(index) === key;
}

/** https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets (getter) */
export function adoptedStyleSheetsOf(root: NodeImpl): CSSStyleSheet[] {
  const rs = rootStylesFor(root, true)!;
  return (rs.adoptedView ??= new Proxy(rs.adopted, new AdoptedSheetChanges(rs)));
}

/** Setter: every entry must be a constructed sheet of the same document. */
export function setAdoptedStyleSheets(root: NodeImpl, value: unknown): void {
  if (value === null || typeof value !== "object" || typeof (value as { length?: unknown }).length !== "number") {
    throw new TypeError(
      "Failed to set the 'adoptedStyleSheets' property: The provided value cannot be converted to a sequence.",
    );
  }
  const list = Array.from(value as ArrayLike<unknown>);
  for (const s of list) validateAdoptedSheet(s, root.doc);
  const rs = rootStylesFor(root, true)!;
  if (rs.index !== null && rs.adopted.length !== 0) rs.discardIndex();
  rs.adopted = list as CSSStyleSheet[];
  rs.adoptedView = null;
  for (const s of rs.adopted) if (s[$doc] === null) s[$doc] = root.doc;
  root.doc[$styleVersion]++;
  syncShadowRegistration(rs);
}

function validateAdoptedSheet(s: unknown, doc: Document): CSSStyleSheet {
  if (!(s instanceof CSSStyleSheet)) {
    throw new TypeError("Failed to set the 'adoptedStyleSheets' property: Failed to convert value to 'CSSStyleSheet'.");
  }
  if (!s[$constructed]) {
    throw new DOMException(
      "Failed to set the 'adoptedStyleSheets' property: Can't adopt non-constructed stylesheets.",
      "NotAllowedError",
    );
  }
  if (s[$doc] !== null && s[$doc] !== doc) {
    throw new DOMException(
      "Failed to set the 'adoptedStyleSheets' property: Sharing constructed stylesheets in multiple documents is not allowed",
      "NotAllowedError",
    );
  }
  return s;
}
