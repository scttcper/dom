/**
 * Jest DOM's style matcher parses expectations and requires matching property values.
 * https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavestyle
 */
import type { Document } from "@ctrl/dom";
import { describe, expect, test } from "vitest";
import * as stock from "@testing-library/jest-dom/matchers";
import * as ours from "../../src/jest-dom/matchers.ts";

declare const document: Document;

const ctx = {
  isNot: false,
  utils: { matcherHint: () => "", diff: () => "", printReceived: String, RECEIVED_COLOR: String },
} as any;

describe("toHaveStyle — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavestyle", () => {
  // Upstream (to-have-style.js): `typeof css === 'object' ? css : parseCSS(css, ...)`. Whatever is
  // not an object goes to the CSS parser as text; null is an object and reaches Object.keys.
  test.each([
    ["undefined", undefined, "Syntax error parsing expected css: property missing ':'"],
    ["a number", 1, "Syntax error parsing expected css: property missing ':'"],
    ["a boolean", true, "Syntax error parsing expected css: property missing ':'"],
    ["a function", () => "color: red", "Syntax error parsing expected css: missing '}'"],
    ["a symbol", Symbol.iterator, "Cannot convert a Symbol value to a string"],
    ["null", null, "Cannot convert undefined or null to object"],
  ])("%s as the expectation throws what upstream throws", (_name, css, message) => {
    const element = document.createElement("div");
    element.setAttribute("style", "color: red");

    expect(() => (ours.toHaveStyle as any).call(ctx, element, css)).toThrow(message);
    expect(() => (stock.toHaveStyle as any).call(ctx, element, css)).toThrow(message);
  });

  test("reports malformed CSS for both positive and negated assertions", () => {
    const element = document.createElement("div");

    expect(() => expect(element).toHaveStyle("font-weight bold")).toThrow("Syntax error parsing expected css");
    expect(() => expect(element).not.toHaveStyle("font-weight bold")).toThrow("Syntax error parsing expected css");
  });

  test("matches a transition with valid easing and rejects a different easing value", () => {
    const element = document.createElement("div");
    element.setAttribute(
      "style",
      "transition: opacity 0.2s ease-out, top 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)",
    );
    document.body!.append(element);
    try {
      expect(element).toHaveStyle(
        "transition: opacity 0.2s ease-out, top 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)",
      );
      expect(element).not.toHaveStyle("transition: opacity 0.2s ease-out, top 0.3s ease-in");
    } finally {
      element.remove();
    }
  });
});
