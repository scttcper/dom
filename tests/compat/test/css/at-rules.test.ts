/**
 * Descriptor at-rules in style sheets — differential against jsdom, which (from 31) parses each
 * into its own CSSRule interface instead of dropping it, and accepts them from `insertRule`.
 *
 * Specs:
 *   - CSSOM, CSSPageRule / CSSMarginRule: https://drafts.csswg.org/cssom/#the-csspagerule-interface
 *   - CSS Counter Styles, CSSCounterStyleRule: https://drafts.csswg.org/css-counter-styles-3/#the-csscounterstylerule-interface
 *   - CSS Fonts 4, CSSFontFeatureValuesRule: https://drafts.csswg.org/css-fonts-4/#om-fontfeaturevalues
 *   - CSS Fonts 4, CSSFontPaletteValuesRule: https://drafts.csswg.org/css-fonts-4/#om-fontpalettevalues
 *   - CSS Fonts 4, CSSFontFaceDescriptors: https://drafts.csswg.org/css-fonts-4/#cssfontfacedescriptors
 *   - CSS Anchor Positioning, CSSPositionTryRule: https://drafts.csswg.org/css-anchor-position-1/#interfaces
 *   - CSS View Transitions 2, CSSViewTransitionRule: https://drafts.csswg.org/css-view-transitions-2/#cssviewtransitionrule
 *   - CSS Mixins, CSSFunctionRule: https://drafts.csswg.org/css-mixins-1/#cssfunctionrule
 *   - CSS Counter Styles, descriptor grammars: https://drafts.csswg.org/css-counter-styles-3/#counter-style-system
 *   - CSS Fonts 4, @font-palette-values descriptors: https://drafts.csswg.org/css-fonts-4/#font-palette-values
 *   - CSS Fonts 4, <family-name>: https://drafts.csswg.org/css-fonts-4/#font-family-name-syntax
 */
import { describe } from "vitest";
import { differential, type AnyWindow } from "../../src/harness.ts";

const SHEET = `
@font-feature-values Font One, 'Two' { font-display: swap; @swash { a: 1; } @styleset { nice-style: 12; b: 1 2 3; } @annotation { x: 4 } }
@counter-style thumbs { system: cyclic; symbols: x y; suffix: ' '; pad: 2 '0'; }
@counter-style none { system: cyclic }
@font-palette-values --identifier { font-family: Bixa; override-colors: 0 red; }
@font-palette-values nodash { font-family: Bixa; }
@font-palette-values --no-family { base-palette: 1 }
@counter-style decimal { system: cyclic }
@counter-style e { system: fixed; symbols: a; bogus: x }
@view-transition { navigation: bogus; types: none }
@position-try --p { color: red; margin: 1px; width: 10px; top: 1px !important }
@position-try --b { top: anchor(bottom); position-area: top; bogus: 1 }
@view-transition { types: a b; navigation: auto }
@view-transition { }
@view-transition { navigation: auto; navigation: bogus }
@view-transition { types: 1px }
@view-transition { types: a; types: 1px }
@view-transition { types: none a }
@view-transition { navigation: AUTO }
@function --negate(--value <length>: 0px, --b, --c type(<length> | auto)) returns <length> { --t: 1; result: calc(-1 * var(--value)); @media (width > 1px) { result: 2px } }
@function --f() { result: 1 }
@page :first { margin: 1in; @top-left { content: 'x'; color: red } @bogus { x: 1 } }
@page { }
@font-face { font-family: X; src: url(x.woff); font-display: swap }
`;

function sheet(w: AnyWindow, css: string): AnyWindow {
  const style = w.document.createElement("style");
  style.textContent = css;
  w.document.head.appendChild(style);
  return style.sheet;
}

function describeRule(rule: AnyWindow): unknown {
  const out: Record<string, unknown> = {
    interface: rule.constructor.name,
    type: rule.type,
    cssText: rule.cssText,
  };
  for (const key of ["name", "fontFamily", "system", "symbols", "suffix", "pad", "navigation", "returnType"]) {
    if (key in rule) out[key] = rule[key];
  }
  if ("types" in rule) out.types = [...rule.types];
  if (rule.getParameters !== undefined) out.parameters = rule.getParameters();
  if (rule.style !== undefined)
    out.style = [rule.style.constructor.name, rule.style.length, rule.style.parentRule === rule];
  if (rule.cssRules !== undefined) out.children = [...rule.cssRules].map(describeRule);
  return out;
}

describe("descriptor at-rules — https://drafts.csswg.org/cssom/#css-rules", () => {
  differential("parsing creates each rule's interface and drops invalid preludes", (w) =>
    [...sheet(w, SHEET).cssRules].map(describeRule),
  );

  differential("insertRule throws SyntaxError for an at-rule its parsing drops", (w) => {
    const s = sheet(w, "");
    return [
      "@font-palette-values --p { base-palette: 1 }",
      "@counter-style disc { system: cyclic }",
      "@view-transition x { }",
    ].map((text) => {
      try {
        return s.insertRule(text);
      } catch (e) {
        return (e as Error).name;
      }
    });
  });

  differential("CSSPageRule.insertRule takes margin rules only", (w) => {
    const page = sheet(w, "@page { }").cssRules[0];
    const out: unknown[] = [];
    for (const text of ["@top-left { color: red }", "a { color: red }", "@media print { }", "@top-left {"]) {
      try {
        out.push(page.insertRule(text, page.cssRules.length));
      } catch (e) {
        out.push((e as Error).name);
      }
    }
    return [out, page.cssText];
  });

  differential("insertRule accepts each at-rule at the top level", (w) => {
    const s = sheet(w, "");
    const texts = [
      "@counter-style c { system: cyclic; symbols: a }",
      "@font-palette-values --p { font-family: X; base-palette: 1 }",
      "@position-try --t { left: 0 }",
      "@view-transition { navigation: auto }",
      "@font-feature-values F { @swash { s: 2 } }",
      "@function --g(--x) { result: var(--x) }",
      "@page { @bottom-right { color: blue } }",
    ];
    return texts.map((text) => {
      s.insertRule(text, s.cssRules.length);
      return s.cssRules[s.cssRules.length - 1].cssText;
    });
  });

  differential("CSSViewTransitionRule.types is a frozen array, the same each time", (w) => {
    const rule = sheet(w, "@view-transition { types: a b }").cssRules[0];
    return { frozen: Object.isFrozen(rule.types), same: rule.types === rule.types };
  });

  differential("descriptor interfaces read and write descriptors that are not properties", (w) => {
    const rules = sheet(w, "@font-face { src: url(a.woff); unicode-range: U+0-7F } @page { size: a4 }").cssRules;
    const face = rules[0].style;
    const page = rules[1].style;
    face.fontDisplay = "swap";
    page.pageOrientation = "upright";
    return {
      face: [face.src, face.unicodeRange, face.fontDisplay, face["font-display"]],
      page: [page.size, page.pageOrientation],
      cssText: [rules[0].cssText, rules[1].cssText],
    };
  });

  differential("CSSCounterStyleRule setters ignore an invalid name", (w) => {
    const rule = sheet(w, "@counter-style c { system: cyclic }").cssRules[0];
    rule.name = "none";
    const afterNone = rule.name;
    rule.name = "d";
    rule.suffix = "'.'";
    return [afterNone, rule.name, rule.cssText];
  });

  differential("CSSFontFeatureValuesRule.fontFamily takes a family list and ignores anything else", (w) => {
    const rule = sheet(w, "@font-feature-values A { @swash { s: 1 } }").cssRules[0];
    rule.fontFamily = "'B', C D";
    const valid = rule.fontFamily;
    rule.fontFamily = "1px";
    return [valid, rule.fontFamily];
  });
});

// Each descriptor value, valid and not: invalid ones are dropped, valid ones serialized.
// oxfmt-ignore
const COUNTER_STYLE_VALUES: [string, string[]][] = [
  ["system", ["CYCLIC", "fixed", "fixed 3", "fixed -2", "fixed 1.5", "extends DISC", "extends decimal", "extends none", "extends foo", "bogus"]],
  ["negative", ["'-'", "'(' ')'", "a b c", "url(x.png)", "linear-gradient(red, blue)", "1"]],
  ["prefix", ["x", "'x'", "x y", "none", "inherit"]],
  ["range", ["auto", "AUTO", "1 5", "5 1", "infinite 5", "1 infinite, 10 20", "1", "1 2 3", "1.5 2", "infinite infinite"]],
  ["pad", ["2 '0'", "'0' 2", "-1 x", "2", "2 x y"]],
  ["fallback", ["DISC", "foo", "none", "a b"]],
  ["symbols", ["a 'b' url(c)", "1", "none"]],
  ["additive-symbols", ["10 x, 5 y", "x 10, 5 y", "5 x, 10 y", "5 x, 5 y", "-1 x", "0 x"]],
  ["speak-as", ["AUTO", "bullets", "spell-out", "LOWER-ROMAN", "foo", "none", "3"]],
];

// oxfmt-ignore
const FONT_PALETTE_VALUES: [string, string[]][] = [
  ["base-palette", ["LIGHT", "dark", "2", "-1", "1.5", "bogus"]],
  ["override-colors", ["0 red", "0 RED, 1 #FF0000", "0 rgb(255 0 0)", "red 0", "-1 red", "0 bogus", "0 currentcolor", "0 Canvas", "0 transparent"]],
  ["font-family", ["Bixa, 'Foo Bar'", "serif", "serif x", "x serif", "default", "1"]],
];

describe("descriptor grammars — https://drafts.csswg.org/css-counter-styles-3/#counter-style-system, https://drafts.csswg.org/css-fonts-4/#font-palette-values", () => {
  describe.each(COUNTER_STYLE_VALUES)("@counter-style %s", (descriptor, values) => {
    differential("parsing keeps a valid value, serialized, and drops an invalid one", (w) =>
      values.map((v) => sheet(w, `@counter-style z { ${descriptor}: ${v} }`).cssRules[0].cssText),
    );
    differential("the attribute setter ignores an invalid value", (w) => {
      const rule = sheet(w, "@counter-style z { }").cssRules[0];
      const idl = descriptor.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
      return values.map((v) => {
        rule[idl] = v;
        return rule[idl];
      });
    });
  });

  describe.each(FONT_PALETTE_VALUES)("@font-palette-values %s", (descriptor, values) => {
    differential("parsing keeps a valid value, serialized, and drops an invalid one", (w) =>
      values.map(
        (v) => sheet(w, `@font-palette-values --p { font-family: X; ${descriptor}: ${v} }`).cssRules[0].cssText,
      ),
    );
  });

  differential("@counter-style lowercases a predefined name in its prelude", (w) =>
    ["LOWER-ROMAN", "Foo", "DISC"].map((n) => sheet(w, `@counter-style ${n} { }`).cssRules[0]?.name ?? null),
  );

  differential(
    "a family name may not use a CSS-wide keyword unquoted",
    (w) =>
      ["inherit bar", "bar inherit", "'inherit' bar"].map(
        (f) => sheet(w, `@font-feature-values ${f} { }`).cssRules[0]?.fontFamily ?? null,
      ),
    {
      jsdomFix: {
        spec: "https://drafts.csswg.org/css-fonts-4/#font-family-name-syntax",
        reason: "jsdom only rejects generic family keywords; the spec also rules out CSS-wide keywords",
        fix: (observed: unknown[]) => [null, null, observed[2]],
      },
    },
  );
});
