/**
 * Math functions in specified values — differential against jsdom 31, which parses, type-checks,
 * simplifies and serializes calc() and friends per CSS Values 4. Where the spec lets a math
 * function simplify further than jsdom does (min()/max()/clamp()/abs() of one non-canonical
 * unit), the expectation follows the spec through `jsdomFix`.
 *
 * Specs:
 *   - CSS Values 4, parse a calculation: https://drafts.csswg.org/css-values-4/#parse-a-calculation
 *   - CSS Values 4, type checking: https://drafts.csswg.org/css-values-4/#calc-type-checking
 *   - CSS Values 4, simplification: https://drafts.csswg.org/css-values-4/#calc-simplification
 *   - CSS Values 4, serialization: https://drafts.csswg.org/css-values-4/#serialize-a-math-function
 *   - CSS Values 4, sort a calculation's children: https://drafts.csswg.org/css-values-4/#sort-a-calculations-children
 *   - CSS Values 4, constants: https://drafts.csswg.org/css-values-4/#calc-constants
 *   - CSS Values 4, comparison functions: https://drafts.csswg.org/css-values-4/#comp-func
 *   - CSS Color 4, resolving sRGB values: https://drafts.csswg.org/css-color-4/#resolving-sRGB-values
 */
import { describe } from "vitest";
import { differential, type AnyWindow } from "../../src/harness.ts";

type Case = readonly [property: string, value: string];

function specified(w: AnyWindow, [property, value]: Case): string {
  const style = w.document.createElement("div").style;
  style.setProperty(property, value);
  return style.getPropertyValue(property);
}

function cases(list: readonly Case[]): void {
  for (const c of list) differential(`${c[0]}: ${c[1]}`, (w) => specified(w, c));
}

describe("simplification, sums — https://drafts.csswg.org/css-values-4/#calc-simplification", () => {
  cases([
    ["width", "calc(1px + 2px)"],
    ["width", "calc(50% + 50%)"],
    ["width", "calc(100% - 16px)"],
    ["width", "calc(10px + 5%)"],
    ["width", "calc(5px - 5px)"],
    ["width", "calc(1px + 0%)"],
    ["width", "calc(1vw + 1VW)"],
    ["width", "CALC(1PX + 2PX)"],
    ["width", "calc(  1px  +  2em )"],
    ["width", "calc(1em + 2px + 3%)"],
    ["width", "calc(100vh - 64px)"],
    ["width", "calc(1px - 1em)"],
    ["width", "calc(1px - -1em)"],
    ["width", "calc(1px + (2% + 3px))"],
    ["width", "calc(1px - (2% + 3px))"],
    ["font-size", "calc(1rem + 0.5vw)"],
    ["width", "calc(0px)"],
    ["width", "calc(-0px)"],
    ["width", "calc(1.23456789px)"],
    ["width", "calc(1e3px)"],
  ]);
});

describe("simplification, canonical units — https://drafts.csswg.org/css-values-4/#canonical-unit", () => {
  cases([
    ["width", "calc(1in)"],
    ["width", "calc(1in + 1px)"],
    ["width", "calc(1cm + 1mm)"],
    ["width", "calc(10Q + 1mm)"],
    ["transition-duration", "calc(1s + 100ms)"],
    ["transition-duration", "calc(100ms)"],
    ["transform", "rotate(calc(10deg + 1turn))"],
    ["transform", "rotate(calc(1rad))"],
  ]);
});

describe("simplification, products — https://drafts.csswg.org/css-values-4/#calc-simplification", () => {
  cases([
    ["width", "calc(2 * 8px)"],
    ["width", "calc(100% - 2 * 8px)"],
    ["margin-left", "calc(-1 * 8px)"],
    ["width", "calc(10px*2)"],
    ["width", "calc(10px * 2 / 4)"],
    ["width", "calc(1px / 3 * 3)"],
    ["width", "calc(100%/3)"],
    ["width", "calc(100% / 3 - 2 * 1em - 2 * 1px)"],
    ["width", "calc(2 * (10px + 5%))"],
    ["width", "calc((100% - 10px) / 3)"],
    ["width", "calc((1px + 2em) / 2)"],
    ["width", "calc(2 * (1px + 2em) * 3)"],
    ["width", "calc(1px * (2 + 3))"],
    ["width", "calc(1px / (2 + 3))"],
    ["width", "calc(10px / 2px * 1px)"],
    ["width", "calc(1px * 2px / 1px)"],
    ["width", "calc(1em * 2em / 1em)"],
    ["width", "calc(1px + sign(1em) * 2px)"],
    ["width", "calc(2 * min(10px, 5%))"],
    ["opacity", "calc(1 / 3)"],
    ["line-height", "calc(1.5 * 1em)"],
  ]);
});

describe("nested calc() and parentheses — https://drafts.csswg.org/css-values-4/#parse-a-calculation", () => {
  cases([
    ["width", "calc(calc(1px))"],
    ["width", "calc((1px))"],
    ["width", "calc(min(10px, 5%) + 2px)"],
    ["width", "calc(max(10px, 20px) + 2px)"],
    ["width", "min(100%, calc(500px - 2rem))"],
    ["width", "max(calc(10px + 5%), 2em)"],
    ["font-size", "clamp(1rem, calc(2vw + 1rem), 3rem)"],
  ]);
});

describe("comparison functions — https://drafts.csswg.org/css-values-4/#comp-func", () => {
  cases([
    ["width", "min(10px, 20px)"],
    ["width", "min(10px, 2em, 20px)"],
    ["width", "min(10px, 5%)"],
    ["width", "min(1in, 50px)"],
    ["width", "max(1px)"],
    ["width", "clamp(10px, 5%, 30px)"],
    ["width", "clamp(10px, 20px, 30px)"],
    ["width", "clamp(none, 5px, 3px)"],
    ["width", "clamp(none, 2em, 3px)"],
    ["opacity", "clamp(50%, 0%, 70%)"],
    ["opacity", "min(0.5, 0)"],
  ]);

  const SAME_UNIT = {
    spec: "https://drafts.csswg.org/css-values-4/#calc-simplification",
    reason: "jsdom keeps min()/max()/clamp()/abs() of one non-canonical unit; the spec combines same-unit children",
  };
  const pinned: readonly [Case, string][] = [
    [["width", "min(1em, 2em)"], "calc(1em)"],
    [["width", "max(1em, 2em, 1px)"], "max(2em, 1px)"],
    [["width", "min(5%, 10%)"], "calc(5%)"],
    [["width", "clamp(1em, 2em, 3em)"], "calc(2em)"],
    [["width", "abs(-1em)"], "calc(1em)"],
  ];
  for (const [c, expected] of pinned)
    differential(`${c[0]}: ${c[1]}`, (w) => specified(w, c), { jsdomFix: { ...SAME_UNIT, fix: () => expected } });
});

describe("other math functions — https://drafts.csswg.org/css-values-4/#math", () => {
  cases([
    ["width", "round(10.4px, 1px)"],
    ["width", "round(up, 10.4px, 1px)"],
    ["width", "round(to-zero, 10.4px, 1px)"],
    ["width", "round(up, 10.4px, 1em)"],
    ["opacity", "round(10.4)"],
    ["width", "mod(10px, 3px)"],
    ["width", "rem(-10px, 3px)"],
    ["width", "abs(-5px)"],
    ["opacity", "sign(-5px)"],
    ["width", "hypot(3px, 4px)"],
    ["opacity", "pow(2, 3)"],
    ["opacity", "sqrt(16)"],
    ["opacity", "log(8, 2)"],
    ["opacity", "exp(0)"],
    ["opacity", "sin(30deg)"],
    ["opacity", "cos(0)"],
    ["transform", "rotate(atan2(1, 1))"],
    ["transform", "rotate(asin(1))"],
  ]);
});

describe("constants and infinity — https://drafts.csswg.org/css-values-4/#calc-constants", () => {
  cases([
    ["width", "calc(pi * 1px)"],
    ["opacity", "calc(e)"],
    ["width", "calc(10px / 0)"],
    ["width", "calc(infinity * 1px)"],
    ["width", "calc(-infinity * 1px)"],
    ["width", "calc(NaN * 1px)"],
    ["width", "calc(infinity * 1em)"],
    ["width", "calc(infinity * 1%)"],
    ["opacity", "calc(infinity)"],
    ["z-index", "calc(infinity)"],
    ["width", "calc(e)"],
  ]);
});

describe("invalid expressions — https://drafts.csswg.org/css-values-4/#calc-type-checking", () => {
  cases([
    ["width", "calc(1px+2px)"],
    ["width", "calc(1px +2px)"],
    ["width", "calc(1px + 2)"],
    ["width", "calc(1px * 2px)"],
    ["width", "calc(10px / 2px)"],
    ["width", "calc(1px / (2em + 3px))"],
    ["width", "round(10.4px)"],
    ["width", "calc(foo)"],
    ["width", "calc()"],
    ["width", "calc(1px 2px)"],
    ["width", "calc(1px, 2px)"],
    ["width", "calc(1foo)"],
    ["z-index", "calc(1px)"],
    ["opacity", "calc(50% + 0.5)"],
    ["box-shadow", "1px calc(2px + 2%)"],
    ["transform", "rotate(sin(30deg))"],
    ["transform", "rotate(calc(0))"],
    ["transform", "scale(calc(2 * 2px))"],
    ["transform", "translateX(calc(10deg))"],
    ["transform", "translateZ(calc(5%))"],
    ["transform", "matrix(calc(1+1), 0, 0, 1, 0, 0)"],
    ["filter", "blur(sin(1deg))"],
  ]);
});

describe("math functions in other values — https://drafts.csswg.org/css-values-4/#math", () => {
  cases([
    ["margin", "calc(1px + 2px) calc(3px * 2)"],
    ["inset", "calc(1in)"],
    ["flex", "1 1 calc(50% - 10px + 2px)"],
    ["border", "calc(1px + 1px) solid red"],
    ["font", "calc(10px + 2px) serif"],
    ["box-shadow", "calc(1px + 1px) 2px red"],
    ["transition", "opacity calc(1s + 100ms)"],
    ["background-position", "calc(10px + 50%) 0"],
    ["transform", "translateX(calc(10px + 5%))"],
    ["transform", "translate(calc(1px + 2px), calc(10px + 5%))"],
    ["transform", "translateX(calc(10px + 5%)) rotate(calc(45deg * 2))"],
    ["transform", "scale(calc(2 * 2))"],
    ["transform", "rotate3d(1, 1, calc(0 + 1), calc(1turn))"],
    ["transform", "perspective(calc(10px * 2))"],
    ["filter", "blur(calc(1px + 2px))"],
    ["filter", "hue-rotate(calc(1turn))"],
    ["translate", "calc(1px + 2px)"],
    ["rotate", "calc(10deg + 1turn)"],
    ["grid-template-columns", "repeat(auto-fill, minmax(calc(10px + 5%), 1fr))"],
    ["grid-template-columns", "calc(1px + 2px) 1fr"],
    ["clip-path", "inset(calc(1px + 1px))"],
    ["width", "fit-content(calc(1px + 2px))"],
    ["line-height", "calc(1 + 0.5)"],
    ["font-weight", "calc(100 * 4)"],
    ["z-index", "calc(1 + 2)"],
  ]);
});

describe("pending-substitution values — https://drafts.csswg.org/css-variables-2/#pending-substitution-value", () => {
  cases([
    ["width", "calc(1px + var(--x))"],
    ["height", "calc(100% - var(--header-height))"],
    ["padding", "max(1rem, env(safe-area-inset-left))"],
  ]);
});

describe("sRGB color channels — https://drafts.csswg.org/css-color-4/#resolving-sRGB-values", () => {
  cases([
    ["color", "rgb(calc(255 / 2) 0 0)"],
    ["color", "rgb(calc(255 / 2), 0, 0)"],
    ["color", "rgb(calc(50% + 10%) 0 0)"],
    ["color", "rgb(0 0 0 / calc(0.5 + 0.1))"],
    ["color", "hsl(calc(90deg + 30deg) 50% 50%)"],
    ["color", "rgb(min(300, 255) 0 0)"],
    ["color", "rgb(calc(1px) 0 0)"],
  ]);
});

describe("other ways to set a declaration — https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block", () => {
  differential("inline style attribute round-trip", (w) => {
    const el = w.document.createElement("div");
    el.setAttribute("style", "width: calc(10px + 5%); margin: calc(2 * 8px) calc(1in); height: calc(1px+2px)");
    return [el.getAttribute("style"), el.style.cssText, el.style.width, el.style.marginLeft];
  });

  differential("style.cssText", (w) => {
    const el = w.document.createElement("div");
    el.style.cssText = "width: calc(100% / 3 - 2 * 1em); top: min(10px, 20px)";
    return el.style.cssText;
  });

  differential("a style sheet rule's cssText", (w) => {
    const style = w.document.createElement("style");
    style.textContent =
      ".a { width: calc(1px + 2px); transform: translateX(calc(10px + 5%)); height: calc(1px * 2px) }";
    w.document.head.appendChild(style);
    return style.sheet.cssRules[0].cssText;
  });
});
