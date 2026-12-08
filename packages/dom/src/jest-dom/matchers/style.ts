// Ports of @testing-library/jest-dom@7.0.1:
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-be-visible.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js

import {
  $impl,
  ELEMENT_NODE,
  F_CONNECTED,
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

/** `el.nodeName === upper` for an element (https://dom.spec.whatwg.org/#element-html-uppercased-qualified-name). */
function nodeNameIs(el: NodeImpl, lower: string, upper: string): boolean {
  if (el.prefix !== null) return false;
  return (el.flags & F_HTML) !== 0 ? asciiLowercase(el.name) === lower : el.name === upper;
}

/** `nodeNameIs` by tag id where the element has one (an HTML element with a known, unprefixed name). */
function nodeIs(el: NodeImpl, tag: number, lower: string, upper: string): boolean {
  return (el.flags & F_HTML) !== 0 && el.prefix === null && el.tag !== 0
    ? el.tag === tag
    : nodeNameIs(el, lower, upper);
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
  let detailsVisibility: boolean;

  if (previousElement) {
    detailsVisibility =
      element.nodeName === "DETAILS" && previousElement.nodeName !== "SUMMARY" ? element.hasAttribute("open") : true;
  } else {
    detailsVisibility = element.nodeName === "DETAILS" ? element.hasAttribute("open") : true;
  }

  return !element.hasAttribute("hidden") && detailsVisibility;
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
  const impl = (element as { [$impl]?: NodeImpl })[$impl];
  const isInDocument =
    impl !== undefined
      ? (impl.flags & F_CONNECTED) !== 0
      : element.ownerDocument === element.getRootNode({ composed: true });
  const isVisible =
    isInDocument &&
    (impl !== undefined && getComputedStyleOverride(impl) === null
      ? isElementVisibleImpl(impl)
      : isElementVisible(element));
  return {
    pass: isVisible,
    message: () => {
      const is = isVisible ? "is" : "is not";
      return [
        this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeVisible`, "element", ""),
        "",
        `Received element ${is} visible${isInDocument ? "" : " (element is not in the document)"}:`,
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
// documents whose CSSStyleDeclaration may serialize colors differently). Keyed by exact CSS
// string (skipping the CSS-text parse + createElement('div')) or serialized object key (skipping
// createElement('div') + shallow copy + Object.keys + idlToCssProp). Only plain string/number
// values are cached so setters/coercions on exotic values still run.
const normalizedByString = new Map<string, NormalizedStyleEntry[]>();
const normalizedByKey = new Map<string, NormalizedStyleEntry[]>();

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

function getNormalizedEntries(
  document: DOMNode,
  css: string | Record<string, unknown>,
  matcherFn: typeof toHaveStyle,
  context: MatcherContext,
): NormalizedStyleEntry[] {
  if (typeof css === "string") {
    const hit = normalizedByString.get(css);
    if (hit !== undefined) return hit;
    const parsed = parseCSS(css, matcherFn, context);
    const entries = normalizeToEntries(document, parsed);
    if (normalizedByString.size >= 512) normalizedByString.clear();
    normalizedByString.set(css, entries);
    return entries;
  }
  // Upstream: `typeof css === 'object' ? css : parseCSS(css, ...)`. A number, undefined or a
  // function is parsed as CSS text (a syntax error), not read as a style object.
  if (typeof css !== "object") return normalizeToEntries(document, parseCSS(css, matcherFn, context));
  const key = normalizedKey(css);
  if (key !== null) {
    const hit = normalizedByKey.get(key);
    if (hit !== undefined) return hit;
  }
  const entries = normalizeToEntries(document, css);
  if (key !== null) {
    if (normalizedByKey.size >= 512) normalizedByKey.clear();
    normalizedByKey.set(key, entries);
  }
  return entries;
}

function getStyleDeclaration(document: DOMNode, css: Record<string, unknown>): Record<string, string> {
  const styles: Record<string, string> = {};

  // The next block is necessary to normalize colors
  const copy = document.createElement("div");
  for (const property of Object.keys(css)) {
    copy.style[property] = css[property];
    styles[property] = copy.style[property];
  }

  return styles;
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

function isSubset(styles: Record<string, string>, computedStyle: DOMNode): boolean {
  const entries = Object.entries(styles);
  if (entries.length === 0) return false;
  for (const [prop, value] of entries) {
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
  const impl = (htmlElement as { [$impl]?: NodeImpl })[$impl];
  if (impl !== undefined && getComputedStyleOverride(impl) === null) {
    const entries = getNormalizedEntries(htmlElement.ownerDocument, css, toHaveStyle, this);
    const pass = isSubsetImpl(entries, impl);
    return {
      pass,
      message: () => {
        const received = htmlElement.ownerDocument.defaultView.getComputedStyle(htmlElement);
        const matcher = `${this.isNot ? ".not" : ""}.toHaveStyle`;
        return [
          this.utils.matcherHint(matcher, "element", ""),
          expectedDiff(this.utils.diff, entriesToRecord(entries), received),
        ].join("\n\n");
      },
    };
  }
  const parsedCSS = typeof css === "object" ? css : parseCSS(css, toHaveStyle, this);
  const expected = getStyleDeclaration(htmlElement.ownerDocument, parsedCSS);
  const { getComputedStyle } = htmlElement.ownerDocument.defaultView;
  const received = getComputedStyle(htmlElement);

  return {
    pass: isSubset(expected, received),
    message: () => {
      const matcher = `${this.isNot ? ".not" : ""}.toHaveStyle`;
      return [this.utils.matcherHint(matcher, "element", ""), expectedDiff(this.utils.diff, expected, received)].join(
        "\n\n",
      );
    },
  };
}
