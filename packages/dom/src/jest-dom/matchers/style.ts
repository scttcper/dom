// Ports of @testing-library/jest-dom@7.0.1:
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-be-visible.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js

import {
  $impl,
  ELEMENT_NODE,
  F_HTML,
  T,
  asciiLowercase,
  computedValue,
  getAttribute,
  getComputedStyleOverride,
  isDisplayNone,
  isVisibilityHidden,
  type NodeImpl,
} from "@ctrl/dom/internal";
import { sameColor } from "../color.ts";
import {
  checkHtmlElement,
  isInDocument,
  matcherHint,
  parseCSS,
  picoRed,
  type DOMNode,
  type MatcherContext,
  type MatcherResult,
} from "../utils.ts";

// --- toBeVisible ------------------------------------------------------------------------

// Ours: on @ctrl/dom, with the window's own getComputedStyle, the same walk runs over NodeImpls
// (isElementVisibleImpl): upstream's goes through the wrappers and a CSSStyleDeclaration per
// ancestor, ~2 µs for an input six levels deep, a third of it in a <form>'s named-property Proxy.
// A replaced getComputedStyle (a test's mock) is read through, as upstream does.

/**
 * `el.nodeName === upper` for an element (https://dom.spec.whatwg.org/#element-html-uppercased-qualified-name),
 * by tag id for a known HTML element.
 */
function nodeIs(el: NodeImpl, tag: number, lower: string, upper: string): boolean {
  if (el.prefix !== null) return false;
  if ((el.flags & F_HTML) === 0) return el.name === upper;
  return el.tag !== 0 ? el.tag === tag : asciiLowercase(el.name) === lower;
}

function isElementVisibleImpl(element: NodeImpl): boolean {
  let previous: NodeImpl | null = null;
  // `parentElement`: the climb ends at a parent that is not an element (document, shadow root).
  for (let el: NodeImpl | null = element; el !== null && el.type === ELEMENT_NODE; previous = el, el = el.parent) {
    // Cheap attribute checks first: skips CSS lookups when hidden or inside closed <details>.
    if (el.attrs !== null && getAttribute(el, "hidden") !== null) return false;
    if (
      nodeIs(el, T.details, "details", "DETAILS") &&
      (previous === null || !nodeIs(previous, T.summary, "summary", "SUMMARY")) &&
      getAttribute(el, "open") === null
    ) {
      return false;
    }
    // isStyleVisible: the computed values getComputedStyle(el) would report.
    if (isDisplayNone(el)) return false;
    if (isVisibilityHidden(el)) return false;
    if (computedValue(el, "opacity") === "0") return false;
  }
  return true;
}

function isStyleVisible(element: DOMNode): boolean {
  const { getComputedStyle } = element.ownerDocument.defaultView;

  const { display, visibility, opacity } = getComputedStyle(element);
  return display !== "none" && visibility !== "hidden" && visibility !== "collapse" && opacity !== "0" && opacity !== 0;
}

function isAttributeVisible(element: DOMNode, previousElement: DOMNode | undefined): boolean {
  if (element.hasAttribute("hidden")) return false;
  return element.nodeName !== "DETAILS" || previousElement?.nodeName === "SUMMARY" || element.hasAttribute("open");
}

function isElementVisible(element: DOMNode, previousElement?: DOMNode): boolean {
  return (
    isStyleVisible(element) &&
    isAttributeVisible(element, previousElement) &&
    (!element.parentElement || isElementVisible(element.parentElement, element))
  );
}

export function toBeVisible(this: MatcherContext, element: DOMNode): MatcherResult {
  checkHtmlElement(element, toBeVisible, this);
  const impl: NodeImpl | undefined = element[$impl];
  const connected = isInDocument(element);
  const isVisible =
    connected &&
    (impl !== undefined && getComputedStyleOverride(impl) === null
      ? isElementVisibleImpl(impl)
      : isElementVisible(element));
  return {
    pass: isVisible,
    message: () => {
      const is = isVisible ? "is" : "is not";
      return [
        matcherHint(this, "toBeVisible", ""),
        "",
        `Received element ${is} visible${connected ? "" : " (element is not in the document)"}:`,
        `  ${this.utils.printReceived(element.cloneNode(false))}`,
      ].join("\n");
    },
  };
}

// --- toHaveStyle ------------------------------------------------------------------------

interface NormalizedStyleEntry {
  readonly prop: string;
  readonly cssProp: string;
  readonly value: string;
}

// Ours: pre-normalized expectations for @ctrl/dom elements (kept separate from foreign jsdom
// documents whose CSSStyleDeclaration may serialize colors differently). Keyed by the CSS string
// (skipping the CSS-text parse + createElement('div')) or by normalizedKey(), whose NULs no CSS text
// has (skipping createElement('div') + shallow copy + Object.keys + idlToCssProp). Only plain
// string/number values are cached so setters/coercions on exotic values still run.
const normalized = new Map<string, NormalizedStyleEntry[]>();

function normalizeToEntries(document: DOMNode, css: Record<string, unknown>): NormalizedStyleEntry[] {
  const keys = Object.keys(css);
  const entries: NormalizedStyleEntry[] = new Array(keys.length);
  const copy = document.createElement("div");
  const style = copy.style;
  for (let i = 0; i < keys.length; i++) {
    const prop = keys[i];
    style[prop] = css[prop];
    entries[i] = { prop, cssProp: idlToCssProp(prop), value: style[prop] };
  }
  return entries;
}

function entriesToRecord(entries: NormalizedStyleEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < entries.length; i++) out[entries[i].prop] = entries[i].value;
  return out;
}

// Upstream: `typeof css === 'object' ? css : parseCSS(css, ...)`. A number, undefined or a
// function is parsed as CSS text (a syntax error), not read as a style object.
function parseExpected(css: unknown, context: MatcherContext): Record<string, unknown> {
  return typeof css === "object" ? (css as Record<string, unknown>) : parseCSS(css, toHaveStyle, context);
}

function getNormalizedEntries(
  document: DOMNode,
  css: string | Record<string, unknown>,
  context: MatcherContext,
): NormalizedStyleEntry[] {
  const key = typeof css === "string" ? css : typeof css === "object" ? normalizedKey(css) : null;
  if (key === null) return normalizeToEntries(document, parseExpected(css, context));
  let entries = normalized.get(key);
  if (entries === undefined) {
    entries = normalizeToEntries(document, parseExpected(css, context));
    if (normalized.size >= 1024) normalized.clear();
    normalized.set(key, entries);
  }
  return entries;
}

function normalizedKey(css: Record<string, unknown>): string | null {
  let key = "";
  for (const property of Object.keys(css)) {
    const value = css[property];
    const type = typeof value;
    if (type !== "string" && type !== "number") return null;
    key += `${property}\u0000${type === "number" ? "n" : "s"}${value as string}\u0001`;
  }
  return key;
}

// Upstream compares strings only. Divergence (same pass/fail whenever upstream's DOM and
// ours serialize a color the same way): when the expected value is a single color, a received
// value that is the same color in another serialization (`red` vs `rgb(255, 0, 0)`) also
// matches. Failure messages still print the raw values, exactly like upstream.
function valueMatches(received: unknown, value: string): boolean {
  return received === value || sameColor(value, received);
}

function isSubset(entries: NormalizedStyleEntry[], computedStyle: DOMNode): boolean {
  if (entries.length === 0) return false;
  for (const { prop, value } of entries) {
    const isCustomProperty = prop.startsWith("--");
    if (valueMatches(computedStyle[prop], value) || valueMatches(computedStyle.getPropertyValue(prop), value)) continue;
    if (!isCustomProperty) {
      const lower = prop.toLowerCase();
      if (valueMatches(computedStyle[lower], value) || valueMatches(computedStyle.getPropertyValue(lower), value))
        continue;
    }
    return false;
  }
  return true;
}

function printoutStyles(styles: Record<string, string>): string {
  return Object.keys(styles)
    .sort()
    .map((prop) => `${prop}: ${styles[prop]};`)
    .join("\n");
}

// Highlights only style rules that were expected but were not found in the received computed
// styles
function expectedDiff(
  diffFn: MatcherContext["utils"]["diff"],
  expected: Record<string, string>,
  computedStyles: DOMNode,
): string {
  const received: Record<string, string> = {};
  for (const prop of Array.from(computedStyles as ArrayLike<string>)) {
    if (expected[prop] !== undefined) received[prop] = computedStyles.getPropertyValue(prop);
  }
  const diffOutput = diffFn(printoutStyles(expected), printoutStyles(received)) as string;
  // Remove the "+ Received" annotation because this is a one-way diff
  return diffOutput.replace(`${picoRed("+ Received")}\n`, "");
}

/**
 * The property a CSSStyleDeclaration attribute stands for
 * (https://drafts.csswg.org/cssom/#idl-attribute-to-css-property): `marginTop` → `margin-top`,
 * `WebkitTransform` and the webkit-cased `webkitTransform` (lowercase first) → `-webkit-transform`,
 * `cssFloat` → `float`. Dashed names and custom properties are returned as they are.
 */
function idlToCssProp(prop: string): string {
  if (prop === "cssFloat") return "float";
  if (prop.startsWith("--") || prop.indexOf("-") !== -1) return prop;
  let out = "";
  let changed = false;
  for (let i = 0; i < prop.length; i++) {
    const c = prop.charCodeAt(i);
    if (c >= 65 && c <= 90) {
      changed = true;
      out += "-" + String.fromCharCode(c + 32);
    } else {
      out += prop[i];
    }
  }
  if (!changed) return prop;
  // https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-webkit-cased-attribute
  return out.startsWith("webkit-") ? "-" + out : out;
}

function isSubsetImpl(entries: NormalizedStyleEntry[], impl: NodeImpl): boolean {
  const len = entries.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const { prop, cssProp, value } = entries[i];
    const received = computedValue(impl, cssProp);
    if (valueMatches(received, value)) continue;
    if (cssProp !== prop && valueMatches(computedValue(impl, prop), value)) continue;
    return false;
  }
  return true;
}

export function toHaveStyle(
  this: MatcherContext,
  htmlElement: DOMNode,
  css: string | Record<string, unknown>,
): MatcherResult {
  checkHtmlElement(htmlElement, toHaveStyle, this);
  const document = htmlElement.ownerDocument;
  const impl: NodeImpl | undefined = htmlElement[$impl];
  let entries: NormalizedStyleEntry[];
  // Our fast path only needs a CSSStyleDeclaration for the message.
  let received: DOMNode;
  let pass: boolean;
  if (impl !== undefined && getComputedStyleOverride(impl) === null) {
    entries = getNormalizedEntries(document, css, this);
    pass = isSubsetImpl(entries, impl);
  } else {
    entries = normalizeToEntries(document, parseExpected(css, this));
    const { getComputedStyle } = document.defaultView;
    received = getComputedStyle(htmlElement);
    pass = isSubset(entries, received);
  }

  return {
    pass,
    message: () => {
      received ??= document.defaultView.getComputedStyle(htmlElement);
      return [
        matcherHint(this, "toHaveStyle", ""),
        expectedDiff(this.utils.diff, entriesToRecord(entries), received),
      ].join("\n\n");
    },
  };
}
