// Internal selector API for other areas (css cascade, testing-library, user-event, html).
//
// https://drafts.csswg.org/selectors-4/#specificity-rules
// https://drafts.csswg.org/selectors-4/#match-a-selector-against-a-pseudo-element
//
// For the css agent: compile a rule's selector list once with `compileSelectorList`, bucket each
// `CompiledSelector` by `keyKind`/`key` (the subject compound's id, else first class, else
// lowercased tag; look elements up with `el.id`, `classTokens(el)`, `asciiLowercase(el.name)`),
// sort by `specificity` (a packed number: compare numerically), and test candidates with
// `matchesSelector(sel, el, pseudoElement?)`.

import type { NodeImpl } from "../nodes/NodeImpl.ts";
import { SelectorParser } from "./parser.ts";
import { serializeSelectorList, withNamespaceContext, type NamespaceContext } from "./serialize.ts";
import {
  ancestorHashes,
  attributeNamesIn,
  type CComplex,
  classPseudoKeyedFn,
  compileClassWithPseudo,
  compileComplex,
  CompileInfo,
  compileSingleClass,
  isTrivialSubjectKey,
  KEY_CLASS,
  KEY_ID,
  KEY_NONE,
  KEY_TAG,
  type Matcher,
  matchComplex,
  matchFeaturelessHost,
  resetMemos,
  setHostContext,
  setScope,
  subjectKey,
  unpackSpecificity,
} from "./compile.ts";
import { $cx, $info } from "../keys.ts";

export { KEY_NONE, KEY_ID, KEY_CLASS, KEY_TAG, unpackSpecificity };
export { buildAncestorFilter, mayMatchAncestors } from "./filter.ts";
export { beginStateDeps, endStateDeps, stateDepsHold, type StateDeps } from "./compile.ts";
export { setHoverTarget, setActiveTarget } from "./state.ts";

/** One complex selector of a compiled list. */
export class CompiledSelector {
  /** Source text of this complex selector (trimmed). */
  declare readonly text: string;
  /** Packed specificity: a * 2^20 + b * 2^10 + c (each saturating at 1023). Compare numerically. */
  declare readonly specificity: number;
  /** KEY_ID / KEY_CLASS / KEY_TAG / KEY_NONE (universal or pseudo-class-only subject). */
  declare readonly keyKind: number;
  /** The id, class name, or lowercased tag name for `keyKind`; "" for KEY_NONE. */
  declare readonly key: string;
  /** Subject pseudo-element without colons ("before", "part::before", ...), or "" for elements. */
  declare readonly pseudoElement: string;
  /** Depends on state not covered by Document._version (focus, hover, checkedness, values, ...). */
  declare readonly volatile: boolean;
  /**
   * Ancestor-filter hashes (filter.ts; -1 = none): names some ancestor of the subject must have.
   * Test with `mayMatchAncestors(h0, h1, h2, h3)` after `buildAncestorFilter(el)`.
   */
  declare readonly h0: number;
  declare readonly h1: number;
  declare readonly h2: number;
  declare readonly h3: number;
  /** Matching needs no :scope, :nth-* memo reset or host context: `matchesSelectorDirect` may skip that setup. */
  declare readonly direct: boolean;
  /** Selector is solely its bucketed class or id key (no other tests/combinators/pseudo-element). */
  declare readonly trivial: boolean;
  /** Remaining matcher when bucket lookup already proved the class key (e.g. `:hover` / `:disabled` for `.class:pseudo`). */
  declare readonly keyedFn: Matcher | null;
  /** @internal */
  declare readonly [$cx]: CComplex;
  /** @internal */
  declare readonly [$info]: CompileInfo;

  constructor(
    cx: CComplex,
    info: CompileInfo,
    fastClass?: string,
    fastVolatile?: boolean,
    keyedFn: Matcher | null = null,
  ) {
    this.text = cx.text;
    this.specificity = cx.specificity;
    if (fastClass !== undefined) {
      this.keyKind = KEY_CLASS;
      this.key = fastClass;
      this.pseudoElement = "";
      this.volatile = fastVolatile === true;
      this.h0 = -1;
      this.h1 = -1;
      this.h2 = -1;
      this.h3 = -1;
      this.direct = true;
      this.trivial = fastVolatile === undefined;
      this.keyedFn = keyedFn;
    } else {
      const key = subjectKey(cx);
      this.keyKind = key.kind;
      this.key = key.value;
      this.pseudoElement = cx.pseudoElement;
      this.volatile = info.volatile;
      const hashes = ancestorHashes(cx);
      this.h0 = hashes.length > 0 ? hashes[0] : -1;
      this.h1 = hashes.length > 1 ? hashes[1] : -1;
      this.h2 = hashes.length > 2 ? hashes[2] : -1;
      this.h3 = hashes.length > 3 ? hashes[3] : -1;
      this.direct = !info.usesScope && info.nthTests.length === 0;
      this.trivial = isTrivialSubjectKey(cx);
      this.keyedFn = null;
    }
    this[$cx] = cx;
    this[$info] = info;
  }

  /** Specificity as an (a, b, c) tuple. */
  get specificityTuple(): [number, number, number] {
    return unpackSpecificity(this.specificity);
  }
}

/** Calls `visit` with the name of every attribute selector in `selector` (as written and lowercased). */
export function selectorAttributeNames(selector: CompiledSelector, visit: (name: string) => void): void {
  attributeNamesIn(selector[$cx], visit);
}

export interface CompiledSelectorList {
  readonly text: string;
  /** CSSOM serialization (https://drafts.csswg.org/cssom/#serialize-a-group-of-selectors), computed lazily. */
  readonly serialized: string;
  readonly selectors: readonly CompiledSelector[];
}

class LazyCompiledSelectorList implements CompiledSelectorList {
  declare readonly text: string;
  declare readonly selectors: readonly CompiledSelector[];
  #serialized: string | null;

  constructor(text: string, selectors: readonly CompiledSelector[], serialized: string | null = null) {
    this.text = text;
    this.selectors = selectors;
    this.#serialized = serialized;
  }

  get serialized(): string {
    return (this.#serialized ??= serializeSelector(this.text) ?? this.text);
  }
}

export interface CompileOptions {
  /** @namespace prefixes declared in the style sheet (prefix → URI; null URI = no namespace). */
  namespaces?: ReadonlyMap<string, string | null>;
  /** The style sheet's default namespace (`@namespace url(...)`), if any. */
  defaultNamespace?: string | null;
}

const SINGLE_CLASS_INFO = new CompileInfo();
SINGLE_CLASS_INFO.treeOnly = false;
const CLASS_PSEUDO_STABLE_INFO = new CompileInfo();
CLASS_PSEUDO_STABLE_INFO.treeOnly = false;
const CLASS_PSEUDO_VOLATILE_INFO = new CompileInfo();
CLASS_PSEUDO_VOLATILE_INFO.treeOnly = false;
CLASS_PSEUDO_VOLATILE_INFO.volatile = true;

/**
 * Common predicate pseudo-classes eligible for the `.class:pseudo` fast path (true = volatile,
 * false = covered by Document._version, matching `STABLE_PREDICATES` in compile.ts).
 */
const FAST_PSEUDOS = new Map<string, boolean>([
  ["hover", true],
  ["focus", true],
  ["focus-visible", true],
  ["focus-within", true],
  ["active", true],
  ["checked", true],
  ["indeterminate", true],
  ["placeholder-shown", true],
  ["valid", true],
  ["invalid", true],
  ["target", true],
  ["disabled", false],
  ["enabled", false],
  ["required", false],
  ["optional", false],
  ["read-only", false],
  ["read-write", false],
  ["open", false],
  ["default", false],
  ["link", false],
  ["any-link", false],
  ["visited", false],
]);

/** Printable ASCII non-hex character: `\c` unescapes literally to `c` under CSS Syntax 3 §4.3.7. */
function isAsciiNonHexEscape(c: number): boolean {
  return c >= 0x20 && c <= 0x7e && !((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66));
}

function isPlainIdentStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

function isPlainIdentChar(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x5f;
}

/**
 * Fast-path compiler for `.className`, Tailwind escaped `.sm\:p-4` / `.w-\[240px\]`, and
 * `.hover\:bg-blue-700:hover` / `.disabled\:opacity-50:disabled`. Returns `undefined` to fall
 * back to `SelectorParser` on anything more complex (or invalid).
 */
function compileFastClassSelector(text: string): CompiledSelectorList | undefined {
  const len = text.length;
  if (len < 2 || text.charCodeAt(0) !== 0x2e) return undefined;
  let i = 1;
  let segStart = 1;
  let out = "";
  const c1 = text.charCodeAt(1);
  if (isPlainIdentStart(c1)) {
    i = 2;
  } else if (c1 === 0x5c) {
    if (len < 3 || !isAsciiNonHexEscape(text.charCodeAt(2))) return undefined;
    segStart = 2;
    i = 3;
  } else if (c1 === 0x2d) {
    if (len < 3) return undefined;
    const c2 = text.charCodeAt(2);
    if (isPlainIdentStart(c2) || c2 === 0x2d) {
      i = 3;
    } else if (c2 === 0x5c) {
      if (len < 4 || !isAsciiNonHexEscape(text.charCodeAt(3))) return undefined;
      out = "-";
      segStart = 3;
      i = 4;
    } else {
      return undefined;
    }
  } else {
    return undefined;
  }
  while (i < len) {
    const c = text.charCodeAt(i);
    if (isPlainIdentChar(c)) {
      i++;
    } else if (c === 0x5c) {
      if (i + 1 >= len || !isAsciiNonHexEscape(text.charCodeAt(i + 1))) return undefined;
      out += text.slice(segStart, i);
      segStart = i + 1;
      i += 2;
    } else {
      break;
    }
  }
  const escaped = segStart !== 1;
  if (i === len) {
    const name = escaped ? out + text.slice(segStart, len) : text.slice(1);
    const sel = new CompiledSelector(compileSingleClass(text, name), SINGLE_CLASS_INFO, name);
    return new LazyCompiledSelectorList(text, [sel], escaped ? null : text);
  }
  if (text.charCodeAt(i) === 0x3a) {
    const pseudo = text.slice(i + 1);
    const volatile = FAST_PSEUDOS.get(pseudo);
    if (volatile !== undefined) {
      const name = escaped ? out + text.slice(segStart, i) : text.slice(1, i);
      const cx = compileClassWithPseudo(text, name, pseudo, volatile);
      if (cx !== null) {
        const info = volatile ? CLASS_PSEUDO_VOLATILE_INFO : CLASS_PSEUDO_STABLE_INFO;
        const sel = new CompiledSelector(cx, info, name, volatile, classPseudoKeyedFn(cx));
        return new LazyCompiledSelectorList(text, [sel]);
      }
    }
  }
  return undefined;
}

const MAX_COMPILED_CACHE = 8192;
/** Max selector prelude length eligible for `compiledListCache` (bounds per-entry memory). */
const MAX_CACHED_SELECTOR_LEN = 96;
/** Compiled selector lists (no @namespace, no :nth-* memos) cached by prelude text. */
const compiledListCache = new Map<string, CompiledSelectorList | null>();

/** Drop cached compiled selector lists (called when pseudo-class predicates are installed/replaced). */
export function clearCompiledSelectorListCache(): void {
  compiledListCache.clear();
}

function cacheCompiledList(text: string, value: CompiledSelectorList | null): void {
  if (text.length > MAX_CACHED_SELECTOR_LEN) return;
  if (compiledListCache.size >= MAX_COMPILED_CACHE) {
    // Evict oldest quarter to avoid thrashing on large (~4-5k rule) stylesheets.
    let drop = MAX_COMPILED_CACHE >>> 2;
    for (const k of compiledListCache.keys()) {
      compiledListCache.delete(k);
      if (--drop === 0) break;
    }
  }
  compiledListCache.set(text, value);
}

/**
 * Parse and compile a selector list (e.g. a style rule's prelude). Returns null when the list is
 * invalid (https://drafts.csswg.org/css-syntax-3/#style-rules — the whole rule is dropped).
 */
export function compileSelectorList(text: string, options?: CompileOptions): CompiledSelectorList | null {
  if (options === undefined && text.length <= MAX_CACHED_SELECTOR_LEN) {
    const cached = compiledListCache.get(text);
    if (cached !== undefined) return cached;
  }
  if (options?.defaultNamespace === undefined) {
    const fast = compileFastClassSelector(text);
    if (fast !== undefined) {
      if (options === undefined) cacheCompiledList(text, fast);
      return fast;
    }
  }
  const parser = new SelectorParser(text);
  const ast = parser.parseSelectorList();
  if (ast === null) {
    if (options === undefined) cacheCompiledList(text, null);
    return null;
  }
  const selectors: CompiledSelector[] = [];
  let cacheable = options === undefined && text.length <= MAX_CACHED_SELECTOR_LEN && ast.items.length <= 4;
  for (let i = 0; i < ast.items.length; i++) {
    // One CompileInfo per complex so `volatile` is per selector.
    const info = new CompileInfo();
    if (options?.namespaces !== undefined) {
      const ns = options.namespaces;
      info.resolve = (prefix) => (ns.has(prefix) ? ns.get(prefix)! : undefined);
    }
    if (options !== undefined && "defaultNamespace" in options) info.defaultNs = options.defaultNamespace;
    const cx = compileComplex(ast.items[i], info);
    if (info.error !== "") {
      if (options === undefined) cacheCompiledList(text, null);
      return null;
    }
    if (info.nthTests.length !== 0) cacheable = false;
    selectors.push(new CompiledSelector(cx, info));
  }
  const list = new LazyCompiledSelectorList(text, selectors);
  if (cacheable) cacheCompiledList(text, list);
  return list;
}

/**
 * `@supports selector(<complex-selector>)` / `CSS.supports("selector(...)")`
 * (https://drafts.csswg.org/css-conditional-4/#support-definition-ext): the selector parses
 * and compiles without relying on forgiving parsing (no :is()/:where() item was dropped).
 */
export function isSupportedSelector(text: string): boolean {
  const ast = new SelectorParser(text).parseSelectorList();
  if (ast === null) return false;
  for (let i = 0; i < ast.items.length; i++) {
    const info = new CompileInfo();
    compileComplex(ast.items[i], info);
    if (info.error !== "" || info.forgivingDropped) return false;
  }
  return true;
}

/** CSSOM serialization of a selector list, or null if it is invalid. */
export function serializeSelector(text: string, namespaces?: NamespaceContext): string | null {
  const ast = new SelectorParser(text).parseSelectorList();
  if (ast === null) return null;
  return namespaces === undefined
    ? serializeSelectorList(ast)
    : withNamespaceContext(namespaces, () => serializeSelectorList(ast));
}

export interface MatchOptions {
  /** :scope element (default: none, so :scope matches nothing... per css, :scope = :root in style rules). */
  scope?: NodeImpl | null;
  /** When matching rules from a shadow tree's style sheets: that tree's host (enables :host, :host(), :host-context()). */
  shadowHost?: NodeImpl | null;
}

/** Strip leading colons: "::before" / ":before" / "before" → "before". */
function normalizePseudo(p: string): string {
  let i = 0;
  while (i < p.length && p.charCodeAt(i) === 0x3a) i++;
  return i === 0 ? p : p.slice(i);
}

/**
 * Whether `sel` matches `el` (or, with `pseudoElement`, that pseudo-element of `el`).
 * A selector with a pseudo-element only matches when the same pseudo-element is requested.
 */
export function matchesSelector(
  sel: CompiledSelector,
  el: NodeImpl,
  pseudoElement?: string | null,
  options?: MatchOptions,
): boolean {
  const want =
    pseudoElement === undefined || pseudoElement === null || pseudoElement === "" ? "" : normalizePseudo(pseudoElement);
  if (sel.pseudoElement !== want) return false;
  const prevScope = setScope(options?.scope ?? null);
  const prevHost = options?.shadowHost !== undefined ? setHostContext(options.shadowHost) : null;
  try {
    // The host itself is featureless for its shadow tree's rules.
    if (options?.shadowHost !== undefined && options.shadowHost === el) return matchFeaturelessHost(sel[$cx], el);
    return matchComplex(sel[$cx], el);
  } finally {
    setScope(prevScope);
    if (options?.shadowHost !== undefined) setHostContext(prevHost);
    if (sel[$info].nthTests.length !== 0) resetMemos(sel[$info]);
  }
}

/**
 * `matchesSelector` for the cascade's hot loop: `pseudoElement` already normalized ("" for the
 * element itself), no :scope element and no shadow host. Selectors that need no per-call setup
 * (`direct`) run their matcher without the save/restore and try/finally.
 */
export function matchesSelectorDirect(sel: CompiledSelector, el: NodeImpl, pseudoElement: string): boolean {
  if (sel.pseudoElement !== pseudoElement) return false;
  if (sel.direct) return sel[$cx].fn(el);
  return matchesSelector(sel, el, pseudoElement);
}

/** Highest specificity among the selectors of `list` that match `el` (-1 when none match). */
export function matchingSpecificity(
  list: CompiledSelectorList,
  el: NodeImpl,
  pseudoElement?: string | null,
  options?: MatchOptions,
): number {
  let best = -1;
  const s = list.selectors;
  for (let i = 0; i < s.length; i++) {
    if (s[i].specificity > best && matchesSelector(s[i], el, pseudoElement, options)) best = s[i].specificity;
  }
  return best;
}
