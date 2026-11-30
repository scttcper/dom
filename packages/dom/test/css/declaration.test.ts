/**
 * CSSStyleDeclaration: inline style, value parsing/serialization, shorthands.
 *
 * Specs:
 *   CSSOM §6.6 CSSStyleDeclaration — https://drafts.csswg.org/cssom/#the-cssstyledeclaration-interface
 *   CSSOM §6.6.1 camel-cased attributes — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-camel-cased-attribute
 *   CSSOM §6.7.2 serializing CSS values — https://drafts.csswg.org/cssom/#serializing-css-values
 *   CSSOM §6.7.2 serialize a CSS declaration block — https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block
 *   CSSOM §6.7.2 serialize a CSS declaration — https://drafts.csswg.org/cssom/#serialize-a-css-declaration
 *   CSSOM ElementCSSInlineStyle — https://drafts.csswg.org/cssom/#the-elementcssinlinestyle-mixin
 *
 * Value normalization is differentially tested against jsdom 31 (whose serialization follows the
 * spec and WPT closely): fixtures/declaration-cases.json is run through both, and the cases where
 * we follow the spec instead (or the spec allows either) are listed with the reason. Incremental
 * block serialization (DeclBlock.serialize) is differentially tested against the full algorithm
 * (DeclBlock.serializeAll).
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import { createWindow, type Document } from "@ctrl/dom";
import { $block, type DeclBlock } from "@ctrl/dom/internal";
import { fastLonghand, normalizeLonghandValue } from "../../src/css/values.ts";
import { allPropertyNames } from "../../src/css/properties.ts";

let document: Document;
beforeEach(() => {
  document = createWindow().document;
});

function div(): HTMLElementLike {
  return document.body!.appendChild(document.createElement("div")) as unknown as HTMLElementLike;
}

interface HTMLElementLike {
  style: Record<string, unknown> & {
    cssText: string;
    length: number;
    item(i: number): string;
    getPropertyValue(p: string): string;
    getPropertyPriority(p: string): string;
    setProperty(p: string, v: string | null, prio?: string): void;
    removeProperty(p: string): string;
    [Symbol.iterator](): Iterator<string>;
  };
  getAttribute(n: string): string | null;
  setAttribute(n: string, v: string): void;
  removeAttribute(n: string): void;
}

/**
 * Where we follow the spec (or WPT) and jsdom 31 does not, or the spec leaves the choice open and
 * we keep jsdom 30's output: our serialization, and why. docs/deviations.md "CSS values".
 */
const JSDOM_DIFFERENCES: Record<string, { ours: string; why: string }> = {
  "color|color-mix(in srgb, rgb(255 0 0 / .5), hsl(0 100% 50%))": {
    ours: "color-mix(in srgb, rgba(255, 0, 0, 0.5), rgb(255, 0, 0))",
    why: "colors inside color-mix() serialize as colors (WPT css/css-color/parsing/color-valid-color-mix-function.html: hsl(120, 100%, 50%) → rgb(0, 255, 0)); jsdom 31 keeps them as written",
  },
  "color|color-mix(in srgb, lab(50% 40 59.5), #00f)": {
    ours: "color-mix(in srgb, lab(50 40 59.5), rgb(0, 0, 255))",
    why: "lab() lightness serializes as a number (WPT css/css-color/parsing/color-valid-lab.html); jsdom 31 keeps the nested color as written",
  },
  "color|light-dark(#fff, rgb(0 0 0 / 50%))": {
    ours: "light-dark(rgb(255, 255, 255), rgba(0, 0, 0, 0.5))",
    why: "both colors serialize as colors; jsdom 31 converts the first and keeps the second as written",
  },
  "background-image|linear-gradient(#f00 10% 20%, #00f)": {
    ours: "linear-gradient(rgb(255, 0, 0) 10% 20%, rgb(0, 0, 255))",
    why: "a two-position color stop may serialize either way (https://drafts.csswg.org/css-images-4/#color-stop-syntax); jsdom 31 splits it into two stops",
  },
  "color|lab(50 40 59.5 / 0.123456)": {
    ours: "lab(50 40 59.5 / 0.123)",
    why: "alpha precision is implementation-defined above round-tripping integer percentages (https://drafts.csswg.org/css-color-4/#serializing-alpha-values); jsdom 31 keeps 6 digits",
  },
  "color|color(srgb 0.123456789 0 0)": {
    ours: "color(srgb 0.12346 0 0)",
    why: "channel precision is implementation-defined above 10 bits for srgb (https://drafts.csswg.org/css-color-4/#serializing-color-function-values); jsdom 31 keeps 6 digits",
  },
  "background-image|radial-gradient(circle at 50% 50%, #f00, #00f)": {
    ours: "radial-gradient(circle at 50% 50%, rgb(255, 0, 0), rgb(0, 0, 255))",
    why: "the default position may be kept (WPT css/css-images/parsing/gradient-position-valid.html accepts both); jsdom 31 drops it",
  },
  "background-image|conic-gradient(from 0deg, #f00, #00f)": {
    ours: "conic-gradient(from 0deg, rgb(255, 0, 0), rgb(0, 0, 255))",
    why: "the default angle may be kept; jsdom 31 drops it",
  },
};

describe("§6.7.2 serializing CSS values (differential vs jsdom) — https://drafts.csswg.org/cssom/#serialize-a-css-value", () => {
  const cases = JSON.parse(readFileSync(new URL("./fixtures/declaration-cases.json", import.meta.url), "utf8")) as [
    string,
    string,
  ][];
  const jsdomStyle = new JSDOM("<div></div>").window.document.querySelector("div")!.style;
  for (const [prop, value] of cases) {
    const name = `setProperty(${JSON.stringify(prop)}, ${JSON.stringify(value)})`;
    const difference = JSDOM_DIFFERENCES[`${prop}|${value}`];
    if (difference) {
      test(`${name} serializes per spec where jsdom differs`, () => {
        const ours = div().style;
        ours.setProperty(prop, value);
        jsdomStyle.cssText = "";
        jsdomStyle.setProperty(prop, value);
        expect(ours.getPropertyValue(prop)).toBe(difference.ours);
        // Still a difference: when jsdom changes, revisit the entry.
        expect(jsdomStyle.getPropertyValue(prop), difference.why).not.toBe(difference.ours);
      });
    } else {
      test(`${name} matches jsdom getPropertyValue and cssText`, () => {
        const ours = div().style;
        ours.setProperty(prop, value);
        jsdomStyle.cssText = "";
        jsdomStyle.setProperty(prop, value);
        expect(ours.getPropertyValue(prop)).toBe(jsdomStyle.getPropertyValue(prop));
        expect(ours.cssText).toBe(jsdomStyle.cssText);
      });
    }
  }
});

describe("§6.6.1 named attributes — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-camel-cased-attribute", () => {
  test("camelCase, dashed and webkit-cased attributes read and write the same declaration", () => {
    const s = div().style;
    s.backgroundColor = "red";
    expect(s["background-color"]).toBe("red");
    s.webkitUserSelect = "none";
    expect(s.WebkitUserSelect).toBe("none");
    expect(s.getPropertyValue("-webkit-user-select")).toBe("none");
  });

  test("cssFloat maps to float", () => {
    const s = div().style;
    s.cssFloat = "left";
    expect(s.float).toBe("left");
    expect(s.cssText).toBe("float: left;");
  });

  test("attributes live on the prototype (no Proxy, no own properties)", () => {
    const s = div().style;
    expect(Object.hasOwn(s, "color")).toBe(false);
    expect("color" in s).toBe(true);
  });

  test("assigning null clears; numbers are stringified and validated like React's unitless numbers", () => {
    const s = div().style;
    s.width = "10px";
    s.width = 20;
    expect(s.width).toBe("10px");
    s.opacity = 0.5;
    expect(s.opacity).toBe("0.5");
    s.width = null;
    expect(s.width).toBe("");
  });

  test("unknown properties are ignored (expando assignment does not create declarations)", () => {
    const s = div().style;
    s.COLOR = "red";
    expect(s.cssText).toBe("");
  });
});

describe("§6.6 CSSStyleDeclaration methods — https://drafts.csswg.org/cssom/#the-cssstyledeclaration-interface", () => {
  test("setProperty with priority / getPropertyPriority / removeProperty returns the old value", () => {
    const s = div().style;
    s.setProperty("color", "red", "important");
    expect(s.getPropertyPriority("color")).toBe("important");
    expect(s.cssText).toBe("color: red !important;");
    s.setProperty("color", "blue", "bogus");
    expect(s.color).toBe("red");
    expect(s.removeProperty("color")).toBe("red");
    expect(s.length).toBe(0);
  });

  test("custom properties keep case and value text", () => {
    const s = div().style;
    s.setProperty("--Main-Color", "  #FFF  ");
    expect(s.getPropertyValue("--Main-Color")).toBe("#FFF");
    expect(s.getPropertyValue("--main-color")).toBe("");
    expect(s.cssText).toBe("--Main-Color: #FFF;");
  });

  test("length/item/indexed access/iteration enumerate longhands", () => {
    const s = div().style;
    s.margin = "1px 2px";
    expect(s.length).toBe(4);
    expect([s[0], s.item(1), s[2], s[3]]).toEqual(["margin-top", "margin-right", "margin-bottom", "margin-left"]);
    expect([...s]).toEqual(["margin-top", "margin-right", "margin-bottom", "margin-left"]);
    expect(s[4]).toBeUndefined();
    s.removeProperty("margin");
    expect(s[0]).toBeUndefined();
  });

  test("shorthands re-serialize from longhands (margin + margin-top)", () => {
    const s = div().style;
    s.cssText = "margin: 1px; margin-top: 2px";
    expect(s.margin).toBe("2px 1px 1px");
    expect(s.cssText).toBe("margin: 2px 1px 1px;");
  });

  test("important beats a later normal declaration in the same block", () => {
    const s = div().style;
    s.cssText = "color: red !important; color: blue";
    expect(s.cssText).toBe("color: red !important;");
  });

  test("priority follows its declaration through reordering, removal and priority-only edits", () => {
    const s = div().style;
    s.cssText = "top: 0px; left: 1px; color: red !important; top: 2px";
    expect(s.cssText).toBe("left: 1px; color: red !important; top: 2px;");
    s.removeProperty("left");
    expect(s.getPropertyPriority("color")).toBe("important");
    expect(s.getPropertyPriority("top")).toBe("");
    s.setProperty("top", "2px", "important");
    s.setProperty("color", "red");
    expect(s.cssText).toBe("color: red; top: 2px !important;");
  });

  test("shorthand with var() is stored as the shorthand (pending substitution)", () => {
    const s = div().style;
    s.padding = "var(--x) 1px";
    expect(s.padding).toBe("var(--x) 1px");
    expect(s.paddingTop).toBe("");
  });

  test("CSS-wide keywords expand to every longhand and serialize back", () => {
    const s = div().style;
    s.border = "inherit";
    expect(s.borderTopColor).toBe("inherit");
    expect(s.border).toBe("inherit");
  });
});

describe("ElementCSSInlineStyle — https://drafts.csswg.org/cssom/#the-elementcssinlinestyle-mixin", () => {
  test("declaration changes update the style attribute", () => {
    const el = div();
    el.style.color = "red";
    el.style.setProperty("--x", "1");
    expect(el.getAttribute("style")).toBe("color: red; --x: 1;");
  });

  test("style attribute changes re-parse the declaration", () => {
    const el = div();
    const s = el.style;
    el.setAttribute("style", "display: none; width: 10PX");
    expect(s.display).toBe("none");
    expect(s.width).toBe("10px");
    el.removeAttribute("style");
    expect(s.length).toBe(0);
  });

  test("invalid declarations in the attribute are dropped; the attribute text is kept", () => {
    const el = div();
    el.setAttribute("style", "color: nope; width: 1px; bogus");
    expect(el.style.cssText).toBe("width: 1px;");
    expect(el.getAttribute("style")).toBe("color: nope; width: 1px; bogus");
  });
});

describe("§6.7.2 serialize a CSS declaration block, incrementally — https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block", () => {
  test("declarations appended one at a time (React's mount writes) serialize onto the previous text", () => {
    const el = div();
    el.style.position = "absolute";
    el.style.left = "0px";
    el.style.setProperty("--anchor-width", "10px");
    el.style.transform = "translate(0px, 0px)";
    expect(el.getAttribute("style")).toBe(
      "position: absolute; left: 0px; --anchor-width: 10px; transform: translate(0px, 0px);",
    );
  });

  test("shorthand loop: an appended longhand that completes an expanded shorthand regroups the earlier longhands", () => {
    const el = div();
    el.style.color = "red";
    el.style.marginTop = "1px";
    el.style.marginRight = "2px";
    el.style.marginBottom = "3px";
    expect(el.getAttribute("style")).toBe("color: red; margin-top: 1px; margin-right: 2px; margin-bottom: 3px;");
    el.style.marginLeft = "4px";
    expect(el.getAttribute("style")).toBe("color: red; margin: 1px 2px 3px 4px;");
  });

  test("shorthand loop: an appended shorthand of a family absent from the earlier declarations groups on its own", () => {
    // Base UI's visually hidden input style, as React writes it.
    const el = div();
    el.style.clipPath = "inset(50%)";
    el.style.overflow = "hidden";
    el.style.border = "0";
    expect(el.getAttribute("style")).toBe("clip-path: inset(50%); overflow: hidden; border: 0px;");
    el.style.padding = "0";
    el.style.width = "1px";
    el.style.margin = "-1px";
    expect(el.getAttribute("style")).toBe(
      "clip-path: inset(50%); overflow: hidden; border: 0px; padding: 0px; width: 1px; margin: -1px;",
    );
  });

  test("shorthand loop: a longhand appended to a family with earlier declarations regroups across them", () => {
    const el = div();
    el.style.borderTopWidth = "1px";
    el.style.color = "red";
    el.style.borderTopStyle = "solid";
    el.style.borderTopColor = "blue";
    expect(el.getAttribute("style")).toBe("border-top: 1px solid blue; color: red;");
  });

  test("a value changed in place outside every shorthand family is spliced into the previous text", () => {
    const el = div();
    el.style.position = "absolute";
    el.style.left = "0px";
    el.style.setProperty("--anchor-width", "10px");
    el.style.left = "12px";
    expect(el.getAttribute("style")).toBe("position: absolute; left: 12px; --anchor-width: 10px;");
    el.style.setProperty("left", "3px", "important");
    expect(el.getAttribute("style")).toBe("position: absolute; left: 3px !important; --anchor-width: 10px;");
    el.style.setProperty("--anchor-width", "200px");
    expect(el.getAttribute("style")).toBe("position: absolute; left: 3px !important; --anchor-width: 200px;");
  });

  test("shorthand loop: a family member's priority changed in place can group its family", () => {
    const el = div();
    el.style.marginTop = "1px";
    el.style.marginRight = "2px";
    el.style.marginBottom = "3px";
    el.style.setProperty("margin-left", "4px", "important");
    expect(el.getAttribute("style")).toBe(
      "margin-top: 1px; margin-right: 2px; margin-bottom: 3px; margin-left: 4px !important;",
    );
    el.style.setProperty("margin-left", "4px");
    expect(el.getAttribute("style")).toBe("margin: 1px 2px 3px 4px;");
  });

  test("a value changed in place next to a grouped shorthand serializes the whole block again", () => {
    const el = div();
    el.style.border = "0";
    el.style.left = "1px";
    el.style.left = "22px";
    expect(el.getAttribute("style")).toBe("border: 0px; left: 22px;");
  });

  test("a value changed in place or a removal serializes the whole block again", () => {
    const el = div();
    el.style.left = "1px";
    el.style.top = "2px";
    el.style.left = "3px";
    expect(el.getAttribute("style")).toBe("left: 3px; top: 2px;");
    el.style.removeProperty("left");
    el.style.width = "4px";
    expect(el.getAttribute("style")).toBe("top: 2px; width: 4px;");
  });

  test("after random edits the style attribute and cssText equal the full algorithm's result", () => {
    // Longhands of every expanded shorthand family, so random edits complete and break shorthands.
    // oxfmt-ignore
    const props = [
      "position", "top", "left", "width", "z-index", "opacity", "--a", "--b",
      "margin-top", "margin-right", "margin-bottom", "margin-left", "margin",
      "padding-top", "padding-right", "padding-bottom", "padding-left", "padding",
      "flex-grow", "flex-shrink", "flex-basis", "flex",
      "border-top-width", "border-top-style", "border-top-color", "border-top",
      "font-style", "font-variant", "font-weight", "font-size", "line-height", "font-family",
    ];
    const values = ["1px", "2px", "auto", "solid", "red", "0", "1", "serif", "normal", "italic", "bold", "10px"];
    // One family and plain longhands, with priorities flipping often: values and priorities changed
    // in place that group or ungroup the family.
    const marginProps = ["margin-top", "margin-right", "margin-bottom", "margin-left", "top", "left"];
    let seed = 1;
    // High bits: the low bits of a power-of-two LCG repeat with tiny periods.
    const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    let regrouped = 0;
    let steps = 0;
    const authored = "left: 3px; flex: 1";
    for (let round = 0; round < 1500; round++) {
      const el = div();
      const block = (el.style as unknown as Record<symbol, DeclBlock>)[$block];
      const focused = round >= 1000;
      for (let op = 0; op < 25; op++) {
        const before = block.serializeAll();
        const kind = random(10);
        const p = focused ? marginProps[random(marginProps.length)] : props[random(props.length)];
        const value = focused ? values[random(2)] : values[random(values.length)];
        if (kind < 6) el.style.setProperty(p, value, random(focused ? 2 : 8) === 0 ? "important" : "");
        else if (kind < 8) el.style.removeProperty(p);
        else if (kind < 9) el.style.cssText = "top: 1px; margin: 2px; --a: x";
        // Writing the attribute keeps the author's text instead of a serialization.
        else el.setAttribute("style", authored);
        const expected = block.serializeAll();
        const attr = el.getAttribute("style");
        if (kind === 9) expect(attr).toBe(authored);
        else if (kind === 8 || expected !== before) expect(attr).toBe(expected);
        expect(el.style.cssText).toBe(expected);
        if (kind < 6 && /(^| )(margin|padding|flex|border-top|font):/.test(expected)) regrouped++;
        // Indexed properties follow appends, removals and reparses.
        const style = el.style as unknown as Record<number, string | undefined>;
        for (let i = 0; i < el.style.length; i++) expect(style[i]).toBe(el.style.item(i));
        expect(style[el.style.length]).toBeUndefined();
        steps++;
      }
    }
    expect(steps).toBe(37_500);
    expect(regrouped).toBeGreaterThan(100);
  });
});

describe("§6.7.2 serializing CSS values: canonical numbers and keywords without tokenizing — https://drafts.csswg.org/cssom/#serialize-a-css-value", () => {
  test("the fast path agrees with the full path for every property, number, dimension, percentage and keyword", () => {
    // oxfmt-ignore
    const numbers = [
      "0", "1", "12", "-1", "-12", "0.5", "-0.5", "1.25", "012", "00", "1.50", "1.", ".5", "-0", "+1", "1e3",
      "0.000001", "0.0000001", "123456789012345", "1234567890123456", "1234567890.12345",
    ];
    const units = ["", "px", "%", "em", "vh", "s", "ms", "deg", "turn", "PX", "x", "e", "px%"];
    // oxfmt-ignore
    const keywords = [
      "auto", "none", "inherit", "initial", "unset", "revert", "revert-layer", "flex", "inline-block", "block",
      "contents", "absolute", "hidden", "visible", "nowrap", "bold", "normal", "red", "transparent",
      "currentcolor", "foo", "a--b", "Auto", "-webkit-box", "h1",
    ];
    const values = [...keywords];
    for (const num of numbers) for (const unit of units) values.push(num + unit);
    let accepted = 0;
    for (const name of allPropertyNames()) {
      for (const value of values) {
        const fast = fastLonghand(name, value);
        if (fast === undefined) continue;
        accepted++;
        expect(`${name}: ${fast}`).toBe(`${name}: ${normalizeLonghandValue(name, value)}`);
      }
    }
    expect(accepted).toBeGreaterThan(10_000);
    expect([
      fastLonghand("left", "12px"),
      fastLonghand("opacity", "0.5"),
      fastLonghand("position", "absolute"),
      fastLonghand("display", "flex"),
      fastLonghand("z-index", "10"),
      fastLonghand("transition-duration", "150ms"),
    ]).toEqual(["12px", "0.5", "absolute", "flex", "10", "150ms"]);
  });
});

describe("§6.6 setProperty with expanded shorthands — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-setproperty", () => {
  test("the same shorthand value on two elements expands independently (shared expansions are not modified)", () => {
    const a = div();
    const b = div();
    a.style.border = "1px solid red";
    b.style.border = "1px solid red";
    a.style.borderTopColor = "blue";
    expect(a.style.borderTopColor).toBe("blue");
    expect(b.style.borderTopColor).toBe("red");
    expect(b.getAttribute("style")).toBe("border: 1px solid red;");
  });

  test("repeated invalid, var() and CSS-wide keyword shorthand values give the same result every time", () => {
    for (let round = 0; round < 2; round++) {
      const s = div().style;
      s.margin = "bogus";
      expect(s.cssText).toBe("");
      s.padding = "var(--x) 1px";
      expect(s.padding).toBe("var(--x) 1px");
      expect(s.paddingTop).toBe("");
      s.border = "inherit";
      expect(s.borderTopColor).toBe("inherit");
      expect(s.border).toBe("inherit");
    }
  });
});
