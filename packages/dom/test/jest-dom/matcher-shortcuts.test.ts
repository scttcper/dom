/**
 * Differential tests of the shortcuts @ctrl/dom/jest-dom's matchers take on @ctrl/dom elements:
 * reading attributes, class tokens and roles from the node records instead of through the element's
 * methods, and validating the receiver by its record. Each must give the result and the message
 * stock @testing-library/jest-dom gives for the same element and arguments, including the
 * arguments a shortcut was not written for (a role list, an empty options object, a class
 * separated by non-ASCII whitespace, a receiver that is a copy of an element).
 *
 * Spec of record: stock @testing-library/jest-dom on the same element.
 *   toHaveRole — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-role.js
 *   toHaveClass — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-class.js
 *   toHaveTextContent — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-text-content.js
 *   toHaveAttribute — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-attribute.js
 *   toBeChecked — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-be-checked.js
 *   toHaveFormValues — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-form-values.js
 *   toBeVisible — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-be-visible.js
 *   checkHtmlElement / checkNode — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/utils.js
 * What the shortcuts stand in for:
 *   DOM class tokens split on ASCII whitespace — https://infra.spec.whatwg.org/#split-on-ascii-whitespace
 *   RegExp `\s` (upstream's split) — https://tc39.es/ecma262/#sec-compiletocharset
 *   Element nodeName / tagName — https://dom.spec.whatwg.org/#dom-element-tagname
 *   A createHTMLDocument() document has no browsing context, so a null defaultView (the receiver
 *   check then reads the public defaultView, which a test may override) —
 *   https://dom.spec.whatwg.org/#dom-domimplementation-createhtmldocument
 *
 * @vitest-environment ctrl-dom
 */
import { describe, expect, test, vi } from "vitest";
import * as stock from "@testing-library/jest-dom/matchers";
import * as ours from "../../src/jest-dom/matchers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */

const describeCtrlDom = process.env.JEST_DOM_IMPL === "stock" ? describe.skip : describe;

declare const document: any;

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";

const context = (isNot: boolean): any => ({
  isNot,
  equals: Object.is,
  utils: {
    matcherHint: (...parts: unknown[]) => parts.join(" "),
    diff: () => "",
    printReceived: String,
    printExpected: String,
    stringify: String,
    printWithType: (name: string, value: unknown) => `${name}: ${String(value)}`,
    RECEIVED_COLOR: String,
    EXPECTED_COLOR: String,
  },
});

/** "pass", "fail" or what was thrown, with the message a failing assertion would print. */
function outcome(lib: any, matcher: string, isNot: boolean, args: unknown[]): { result: string; message: string } {
  try {
    const { pass, message } = lib[matcher].call(context(isNot), ...args);
    return { result: pass ? "pass" : "fail", message: message() };
  } catch (error) {
    return { result: `throws ${(error as Error).name}`, message: (error as Error).message };
  }
}

function element(html: string): any {
  document.body.innerHTML = html;
  return document.body.firstChild;
}

/** An element whose class attribute separates two classes with one character. */
const separated = (separator: string) => element(`<div class="hot${separator}cold"></div>`);

function inClosedDetails(detailsNamespace: string, detailsName: string, childNamespace: string, childName: string) {
  const details = document.createElementNS(detailsNamespace, detailsName);
  const child = details.appendChild(document.createElementNS(childNamespace, childName));
  document.body.replaceChildren(details);
  return child;
}

function svgInput() {
  const input = document.createElementNS(SVG_NS, "input");
  input.type = "checkbox";
  input.checked = true;
  document.body.replaceChildren(input);
  return input;
}

/** The body of a `createHTMLDocument()` document (no browsing context, so no window). */
function windowlessBody() {
  const windowless = document.implementation.createHTMLDocument("pip");
  windowless.body.className = "theme-light";
  windowless.body.textContent = "Picture";
  return windowless.body;
}

/** The same, with the page's window defined as its document's defaultView. */
function windowlessBodyWithDefaultView() {
  const body = windowlessBody();
  Object.defineProperty(body.ownerDocument, "defaultView", { value: document.defaultView });
  return body;
}

type Row = [name: string, matcher: string, args: () => unknown[], result: string];

const ROWS: Row[] = [
  // toHaveRole: the expectation is one role, compared with each space-separated token.
  [
    "a role list is not one of its own tokens",
    "toHaveRole",
    () => [element(`<div role="switch button"></div>`), "switch button"],
    "fail",
  ],
  ["the first token", "toHaveRole", () => [element(`<div role="switch button"></div>`), "switch"], "pass"],
  ["a fallback token", "toHaveRole", () => [element(`<div role="switch button"></div>`), "button"], "pass"],
  ["part of a token", "toHaveRole", () => [element(`<div role="switch button"></div>`), "butt"], "fail"],
  ["the empty string against role=''", "toHaveRole", () => [element(`<div role=""></div>`), ""], "fail"],
  ["undefined against an explicit role", "toHaveRole", () => [element(`<div role="button"></div>`), undefined], "fail"],
  ["null against an explicit role", "toHaveRole", () => [element(`<div role="button"></div>`), null], "fail"],
  ["an implicit role", "toHaveRole", () => [element(`<button></button>`), "button"], "pass"],

  // toHaveTextContent: the default is the whole options object, so {} does not normalize.
  ["no options normalizes whitespace", "toHaveTextContent", () => [element(`<p>a   b</p>`), "a b"], "pass"],
  ["{} does not normalize", "toHaveTextContent", () => [element(`<p>a   b</p>`), "a b", {}], "fail"],
  [
    "normalizeWhitespace: undefined does not normalize",
    "toHaveTextContent",
    () => [element(`<p>a   b</p>`), "a b", { normalizeWhitespace: undefined }],
    "fail",
  ],
  [
    "normalizeWhitespace: true normalizes",
    "toHaveTextContent",
    () => [element(`<p>a   b</p>`), "a b", { normalizeWhitespace: true }],
    "pass",
  ],
  [
    "normalizeWhitespace: false still replaces a no-break space",
    "toHaveTextContent",
    () => [element(`<p>a b</p>`), "a b", { normalizeWhitespace: false }],
    "pass",
  ],
  ["null options", "toHaveTextContent", () => [element(`<p>a b</p>`), "a b", null], "throws TypeError"],

  // toHaveClass: upstream splits the class attribute on /\s+/, not only on ASCII whitespace.
  ...["\v", " ", " ", " ", " ", "　", "﻿", "\t", "\n"].map((separator): Row => [
    `a class after U+${separator.charCodeAt(0).toString(16).padStart(4, "0")}`,
    "toHaveClass",
    () => [separated(separator), "cold"],
    "pass",
  ]),
  ["exact classes around an em space", "toHaveClass", () => [separated(" "), "hot cold", { exact: true }], "pass"],
  ["a zero width space separates nothing", "toHaveClass", () => [separated("​"), "cold"], "fail"],
  ["a trailing null is read as the options", "toHaveClass", () => [separated(" "), "hot", null], "throws TypeError"],
  ["an array of classes is flattened", "toHaveClass", () => [separated(" "), ["hot"], "cold"], "pass"],
  ["an array with a missing class", "toHaveClass", () => [separated(" "), ["warm"], "cold"], "fail"],

  // toHaveAttribute: the name goes through the DOM's string conversion.
  ["null names the attribute 'null'", "toHaveAttribute", () => [element(`<div null="ok"></div>`), null, "ok"], "pass"],
  ["undefined names the attribute 'undefined'", "toHaveAttribute", () => [element(`<div></div>`), undefined], "fail"],
  [
    "an HTML attribute name in another case",
    "toHaveAttribute",
    () => [element(`<div data-x="1"></div>`), "DATA-X", "1"],
    "pass",
  ],

  // The receiver has to be the node, not something carrying its record.
  ["a spread copy of an element", "toBeInTheDocument", () => [{ ...element(`<button>Save</button>`) }], "throws Error"],
  [
    "a spread copy of an element as a node",
    "toHaveTextContent",
    () => [{ ...element(`<button>Save</button>`) }, "Save"],
    "throws Error",
  ],
  [
    "a spread copy of an element with a class",
    "toHaveClass",
    () => [{ ...element(`<button class="a"></button>`) }, "a"],
    "throws Error",
  ],

  // A createHTMLDocument() document has no browsing context, so no window; upstream reads the
  // public defaultView, which a test can override with a window (Sentry's picture-in-picture spec).
  ["a body in a windowless document", "toHaveClass", () => [windowlessBody(), "theme-light"], "throws Error"],
  [
    "a body in a windowless document as a node",
    "toHaveTextContent",
    () => [windowlessBody(), "Picture"],
    "throws Error",
  ],
  [
    "a body in a windowless document whose defaultView is the window",
    "toHaveClass",
    () => [windowlessBodyWithDefaultView(), "theme-light"],
    "pass",
  ],
  [
    "a body in a windowless document whose defaultView is the window, as a node",
    "toHaveTextContent",
    () => [windowlessBodyWithDefaultView(), "Picture"],
    "pass",
  ],

  // toBeVisible and toBeChecked ask for nodeName / tagName, which a tag id only answers for known HTML tags.
  [
    "a child of a closed HTML element named DETAILS",
    "toBeVisible",
    () => [inClosedDetails(HTML_NS, "DETAILS", HTML_NS, "div")],
    "fail",
  ],
  [
    "an SVG element named SUMMARY in a closed details",
    "toBeVisible",
    () => [inClosedDetails(HTML_NS, "details", SVG_NS, "SUMMARY")],
    "pass",
  ],
  [
    "an SVG element named summary in a closed details",
    "toBeVisible",
    () => [inClosedDetails(HTML_NS, "details", SVG_NS, "summary")],
    "fail",
  ],
  [
    "a summary in a closed details",
    "toBeVisible",
    () => [inClosedDetails(HTML_NS, "details", HTML_NS, "summary")],
    "pass",
  ],
  ["an SVG element named input with type and checked properties", "toBeChecked", () => [svgInput()], "pass"],
];

describeCtrlDom("matcher shortcuts — https://github.com/testing-library/jest-dom/tree/v7.0.1/src", () => {
  test.each(ROWS)("%s (%s): the result and message of stock jest-dom", (_name, matcher, args, result) => {
    const mine = outcome(ours, matcher, false, args());
    expect(mine.result).toBe(result);
    expect(mine).toEqual(outcome(stock, matcher, false, args()));
  });

  test.each(ROWS)("%s (.not.%s): the result and message of stock jest-dom", (_name, matcher, args) => {
    expect(outcome(ours, matcher, true, args())).toEqual(outcome(stock, matcher, true, args()));
  });

  test.each([
    ["ours", ours],
    ["stock", stock],
  ])("toHaveRole (%s): a message read after the role changed reports the roles the assertion saw", (_name, lib) => {
    const el = element(`<div role="button"></div>`);
    const { pass, message } = (lib.toHaveRole as any).call(context(false), el, "switch");
    el.setAttribute("role", "switch");
    expect([pass, message()]).toEqual([false, expect.stringContaining("button")]);
    expect(message()).not.toContain("  switch\nReceived:\n  switch");
  });

  test.each([
    ["ours", ours],
    ["stock", stock],
  ])("toBeChecked (%s): a message read after the box was checked reports the state by then", (_name, lib) => {
    const el = element(`<input type="checkbox">`);
    const { pass, message } = (lib.toBeChecked as any).call(context(false), el);
    el.checked = true;
    expect([pass, message()]).toEqual([false, expect.stringContaining("Received element is checked:")]);
  });

  test("toHaveFormValues reads a group of controls once, not once per member", () => {
    const form = element(`<form>${'<input type="checkbox" name="ids" value="1" checked>'.repeat(4)}</form>`);
    const checked = vi.spyOn(form.firstChild, "checked", "get");
    expect(outcome(ours, "toHaveFormValues", false, [form, { ids: ["1", "1", "1", "1"] }]).result).toBe("pass");
    expect(checked).toHaveBeenCalledTimes(1);
  });
});
