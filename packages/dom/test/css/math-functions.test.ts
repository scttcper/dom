/**
 * Math functions in specified values: the choices css/math.ts makes where the spec leaves room or
 * where it takes the cheaper path on purpose (docs/deviations.md "CSS values"). The cases where it
 * agrees with jsdom 31 are differential tests in tests/compat/test/css/math-functions.test.ts.
 *
 * Specs:
 *   CSS Values 4 §10.9 parse a calculation — https://drafts.csswg.org/css-values-4/#parse-a-calculation
 *   CSS Values 4 §10.10 simplification — https://drafts.csswg.org/css-values-4/#calc-simplification
 *   CSS Values 4 §10.12 serialization — https://drafts.csswg.org/css-values-4/#serialize-a-math-function
 *   CSS Values 4 §10.7 sign-related functions — https://drafts.csswg.org/css-values-4/#sign-funcs
 */
import { describe, expect, test } from "vitest";
import { createWindow, type HTMLElement } from "@ctrl/dom";

function specified(property: string, value: string): string {
  const style = (createWindow().document.createElement("div") as HTMLElement).style;
  style.setProperty(property, value);
  return style.getPropertyValue(property);
}

describe("kept as written — https://drafts.csswg.org/css-values-4/#parse-a-calculation", () => {
  test.each([
    // Vendor aliases are not math functions; browsers still accept -webkit-calc().
    ["width", "-webkit-calc(1px + 2px)", "-webkit-calc(1px + 2px)"],
    // A function the calculation parser does not know (anchor positioning) keeps the whole value.
    ["top", "calc(anchor(--a top) + 1px)", "calc(anchor(--a top) + 1px)"],
    ["top", "anchor(--a top)", "anchor(--a top)"],
    // Math functions inside gradients and lab()/oklch() channels are not simplified.
    [
      "background-image",
      "linear-gradient(calc(45deg + 45deg), red, blue)",
      "linear-gradient(calc(45deg + 45deg), red, blue)",
    ],
    ["color", "lab(calc(50 + 1) 0 0)", "lab(calc(50 + 1) 0 0)"],
  ])("%s: %s → %s", (property, value, expected) => {
    expect(specified(property, value)).toBe(expected);
  });
});

describe("sign() of a non-canonical unit — https://drafts.csswg.org/css-values-4/#sign-funcs", () => {
  test.each([
    // 1em or 5% may resolve to 0, so their sign is unknown until computed.
    ["opacity", "sign(1em)", "sign(1em)"],
    ["opacity", "sign(5%)", "sign(5%)"],
    ["opacity", "sign(-1in)", "calc(-1)"],
  ])("%s: %s → %s", (property, value, expected) => {
    expect(specified(property, value)).toBe(expected);
  });
});

describe("serialization of what stays — https://drafts.csswg.org/css-values-4/#serialize-a-calculation-tree", () => {
  test.each([
    // A product child of a sum is parenthesized; numbers sort first in a product.
    ["width", "calc(1px + sign(1em) * 2px)", "calc(1px + (2px * sign(1em)))"],
    // A Negate of a non-numeric node serializes as subtraction.
    ["width", "calc(1px - min(1em, 2px))", "calc(1px - min(1em, 2px))"],
    // Division by a non-number stays a division.
    ["width", "calc(1em * 2em / 1em)", "calc(1em * 2em / 1em)"],
    // Arguments of a comparison function drop their calc().
    ["width", "max(calc(10px + 5%), 2em)", "max(5% + 10px, 2em)"],
    // round() keeps a non-default strategy.
    ["width", "round(up, 10.4px, 1em)", "round(up, 10.4px, 1em)"],
  ])("%s: %s → %s", (property, value, expected) => {
    expect(specified(property, value)).toBe(expected);
  });
});
