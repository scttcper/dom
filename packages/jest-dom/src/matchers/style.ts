// Ports of @testing-library/jest-dom@7.0.1:
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-be-visible.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js

import {
  $impl,
  ELEMENT_NODE,
  F_CONNECTED,
  F_HTML,
  asciiLowercase,
  computedValue,
  getAttribute,
  getComputedStyleOverride,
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

function isElementVisibleImpl(element: NodeImpl): boolean {
  let previous: NodeImpl | null = null;
  // `parentElement`: the climb ends at a parent that is not an element (document, shadow root).
  for (let el: NodeImpl | null = element; el !== null && el.type === ELEMENT_NODE; previous = el, el = el.parent) {
    // isStyleVisible: the computed values getComputedStyle(el) would report.
    if (computedValue(el, "display") === "none") return false;
    const visibility = computedValue(el, "visibility");
    if (visibility === "hidden" || visibility === "collapse" || computedValue(el, "opacity") === "0") return false;
    // isAttributeVisible.
    if (getAttribute(el, "hidden") !== null) return false;
    if (
      nodeNameIs(el, "details", "DETAILS") &&
      (previous === null || !nodeNameIs(previous, "summary", "SUMMARY")) &&
      getAttribute(el, "open") === null
    ) {
      return false;
    }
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

function getStyleDeclaration(document: DOMNode, css: Record<string, unknown>): Record<string, string> {
  const key = normalizedKey(css);
  if (key !== null) {
    const hit = normalized.get(key);
    if (hit !== undefined) return { ...hit };
  }
  const styles: Record<string, string> = {};

  // The next block is necessary to normalize colors
  const copy = document.createElement("div");
  for (const property of Object.keys(css)) {
    copy.style[property] = css[property];
    styles[property] = copy.style[property];
  }

  if (key !== null) {
    if (normalized.size >= 512) normalized.clear();
    normalized.set(key, { ...styles });
  }
  return styles;
}

// Ours: the normalized expectation by its properties and values. Upstream builds a <div> and
// writes every property to its style on each call (~0.7 µs of a 1.4 µs toHaveStyle); what it
// reads back depends only on the sequence written (a later invalid value reads back what an
// earlier shorthand set, so the key is the whole sequence). Only strings and numbers are keyed:
// any other value is converted by the setter, which may run user code.
const normalized = new Map<string, Record<string, string>>();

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

function isSubsetImpl(styles: Record<string, string>, impl: NodeImpl): boolean {
  const keys = Object.keys(styles);
  if (keys.length === 0) return false;
  for (let i = 0; i < keys.length; i++) {
    const prop = keys[i];
    const value = styles[prop];
    const cssProp = idlToCssProp(prop);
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
  const parsedCSS = typeof css === "object" ? css : parseCSS(css, toHaveStyle, this);
  const expected = getStyleDeclaration(htmlElement.ownerDocument, parsedCSS);
  const impl = (htmlElement as { [$impl]?: NodeImpl })[$impl];
  if (impl !== undefined && getComputedStyleOverride(impl) === null) {
    const pass = isSubsetImpl(expected, impl);
    return {
      pass,
      message: () => {
        const received = htmlElement.ownerDocument.defaultView.getComputedStyle(htmlElement);
        const matcher = `${this.isNot ? ".not" : ""}.toHaveStyle`;
        return [this.utils.matcherHint(matcher, "element", ""), expectedDiff(this.utils.diff, expected, received)].join(
          "\n\n",
        );
      },
    };
  }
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
