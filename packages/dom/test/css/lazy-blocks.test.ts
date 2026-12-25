/**
 * Style rules whose declaration blocks are parsed on first use (packages/dom/src/css/parser.ts
 * `flatBlockEnd`, cssom.ts `CSSStyleRule[$block]`, cascade.ts `IndexedRule.owner`): what was put
 * off must come out exactly as parsing it at once would have, and a block the character scan
 * cannot be sure of is parsed at once.
 *
 * Specs:
 *   CSS Syntax 3 — consume a qualified rule: https://drafts.csswg.org/css-syntax-3/#consume-qualified-rule
 *   CSS Syntax 3 — consume a block's contents: https://drafts.csswg.org/css-syntax-3/#consume-block-contents
 *   CSS Syntax 3 — consume a string token: https://drafts.csswg.org/css-syntax-3/#consume-string-token
 *   CSS Syntax 3 — consume a url token: https://drafts.csswg.org/css-syntax-3/#consume-url-token
 *   CSS Syntax 3 — consume comments: https://drafts.csswg.org/css-syntax-3/#consume-comment
 *   CSS Nesting — nested style rules: https://drafts.csswg.org/css-nesting-1/#nesting
 *   CSSOM — CSSStyleRule.style: https://drafts.csswg.org/cssom/#dom-cssstylerule-style
 *   CSS Cascade 5 — cascade sorting: https://drafts.csswg.org/css-cascade-5/#cascade-sort
 */
import { beforeEach, describe, expect, test } from "vitest";
import { createWindow, type Document } from "@ctrl/dom";
import * as matchers from "@ctrl/dom/jest-dom/matchers";
import { queryAllByRole } from "@ctrl/dom/testing-library";
import {
  HOT_ALL,
  HOT_DIRECTION,
  HOT_DISPLAY,
  HOT_DISPLAY_NONE,
  HOT_MARGIN,
  HOT_VISIBILITY,
} from "../../src/css/cssom.ts";
import { CSSParser, flatBlockEnd, rawDecls, type RawRule } from "../../src/css/parser.ts";
import { $blockText } from "../../src/keys.ts";

// biome-ignore lint: untyped DOM surface in tests
type Any = any;

/** A rule tree with every block parsed, in a shape toEqual can compare. */
function plain(rules: RawRule[]): unknown {
  return rules.map((rule) => ({
    kind: rule.kind,
    name: rule.name,
    prelude: rule.prelude,
    hasBlock: rule.hasBlock,
    decls: rawDecls(rule).map((d) => [d.name, d.value, d.important]),
    leading: rule.leading,
    rules: plain(rule.rules),
  }));
}

function parse(src: string, lazyBlocks: boolean): { rules: RawRule[]; lazy: number } {
  const parser = new CSSParser(src);
  parser.lazyBlocks = lazyBlocks;
  const rules = parser.parseStylesheet();
  let lazy = 0;
  const count = (list: RawRule[]) => {
    for (const rule of list) {
      if (rule.lazy !== null) lazy++;
      count(rule.rules);
    }
  };
  count(rules);
  return { rules, lazy };
}

// Each block is followed by a second rule: where the first one ends decides what the second is.
const AFTER = " .after { color: green }";

/** Blocks that hold only declarations and that the scan reads as the tokenizer does. */
const FLAT = [
  "color: red",
  "",
  "   ",
  "color: red; margin: 0 auto !important; padding: 1px 2px",
  "color : red ;; ; background:blue",
  'content: "}"; color: red',
  "content: '{ } @media'; color: red",
  'content: "a\'b"; quotes: \'"\' "\'"',
  "/* } */ color: red /* { @x */",
  "color: red /**/; /***/ margin: 0",
  "background: url(a.png); color: red",
  "background: url(\"a}b.png\") , url( 'c{d.png' )",
  "background: URL(data:image/png;base64,AAAA=); color: red",
  "width: calc((1px + 2px) * 3); grid-area: [a] / [b]",
  "font: 12px/1.5 'Helvetica Neue', sans-serif",
  "--token: 12px; --other: var(--token, calc(1px + 2px))",
  "color: red !important; color: blue",
  "unknown-property: whatever(1, 2); COLOR: Red",
  "color: red;;;",
  "margin:0;padding:0;border:1px solid #ccc;display:flex",
  "color: rgb(1 2 3 / 50%); transform: translate(1px, 2px) rotate(3deg)",
  "color:red;not a declaration;margin:0",
  "color",
  ": red; margin: 0",
];

/** Blocks the scan must hand to the parser: a nested rule or at-rule, or something it does not read itself. */
const NOT_FLAT = [
  "color: red; &:hover { color: blue }",
  "color: red; .child { margin: 0 } padding: 1px",
  "@media (min-width: 1px) { color: red }",
  "@layer a; color: red",
  "--block: { a: b }; color: red",
  "content: '\\}'; color: red",
  'content: "a\\"}b"; color: red',
  "color: red\\9; margin: 0",
  "background: url(a}b.png); color: red",
  "background: url(a b.png); color: red",
  "background: url(a'b.png); color: red",
  "background: url(a(b.png); color: red",
  "background: url(a\\)b.png); color: red",
  "width: calc(1px } .x { color: red",
  "grid-area: [a } ]; color: red",
  "color: red) ; margin: 0",
  "content: 'unterminated\n; color: red",
  "color: red; /* unterminated",
  "content: 'no end",
];

describe("flatBlockEnd — finding the end of a block that holds only declarations, https://drafts.csswg.org/css-syntax-3/#consume-block-contents", () => {
  test.each(FLAT)("flat: `%s` ends at its closing brace", (block) => {
    const src = `.a {${block}}${AFTER}`;
    expect(flatBlockEnd(src, 4)).toBe(4 + block.length);
  });

  test.each(NOT_FLAT)("not flat: `%s` is left to the parser", (block) => {
    expect(flatBlockEnd(`.a {${block}}${AFTER}`, 4)).toBe(-1);
  });

  test("a block the text ends in is left to the parser", () => {
    expect(flatBlockEnd(".a { color: red", 4)).toBe(-1);
  });
});

describe("a block parsed later is the block parsed at once — https://drafts.csswg.org/css-syntax-3/#consume-qualified-rule", () => {
  test.each([...FLAT, ...NOT_FLAT])("`%s`, then another rule", (block) => {
    const src = `.a {${block}}${AFTER}`;
    expect(plain(parse(src, true).rules)).toEqual(plain(parse(src, false).rules));
  });

  test("the flat blocks were put off and the others were not", () => {
    for (const block of FLAT) expect(parse(`.a {${block}}`, true).lazy, block).toBe(1);
    // A nested rule's own flat block may be put off; the outer block never is.
    for (const block of NOT_FLAT) expect(parse(`.a {${block}}`, true).rules[0]?.lazy ?? null, block).toBeNull();
  });

  test("rules in at-rules, nested rules, comments and stray tokens between rules", () => {
    const src = `
      @charset "utf-8"; <!-- .a{color:red} -->
      /* a { */ .b , .c > .d{margin:0}/* } */.e{}
      @media (min-width: 600px) { .f{color:red} .g{color:blue;&:hover{color:green}} }
      @supports (display: grid) { @layer x { .h{display:grid} } }
      @keyframes spin { from{transform:rotate(0)} to{transform:rotate(360deg)} }
      @font-face { font-family: X; src: url(x.woff2) }
      } .stray{color:red}
      .i{content:"}"} .j{background:url(k}l.png)} .m{color:red`;
    const lazy = parse(src, true);
    expect(plain(lazy.rules)).toEqual(plain(parse(src, false).rules));
  });
});

describe("CSSStyleRule — declarations parsed when first asked for, https://drafts.csswg.org/cssom/#dom-cssstylerule-style", () => {
  let document: Document & Any;
  let window: Any;
  const pending = (rule: Any): boolean => rule[$blockText] !== null;
  const sheetOf = (css: string): Any => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    return style.sheet;
  };

  beforeEach(() => {
    window = createWindow();
    document = window.document;
  });

  test("a sheet's rules are listed with their selectors and no block parsed", () => {
    const sheet = sheetOf(".a{color:red;margin:0 auto}.b{}.c{ }.d{padding:1px;&:hover{color:blue}}");
    expect([...sheet.cssRules].map((r: Any) => r.selectorText)).toEqual([".a", ".b", ".c", ".d"]);
    expect([...sheet.cssRules].map(pending)).toEqual([true, true, true, false]);
  });

  test("style, cssText and a change through the CSSOM parse the block they concern, and only that one", () => {
    const sheet = sheetOf(".a{color:red;margin:0 auto}.b{color:blue}.c{padding:1px 2px}");
    const [a, b, c] = sheet.cssRules;
    expect(a.style.getPropertyValue("margin")).toBe("0px auto");
    expect(a.style.length).toBe(5);
    expect(b.cssText).toBe(".b { color: blue; }");
    expect([a, b, c].map(pending)).toEqual([false, false, true]);
    c.style.setProperty("color", "green");
    expect(c.cssText).toBe(".c { padding: 1px 2px; color: green; }");
    expect(sheet.cssRules[2]).toBe(c);
  });

  test("the cascade parses the blocks of the rules an element matches — https://drafts.csswg.org/css-cascade-5/#cascade-sort", () => {
    const sheet = sheetOf(
      ".card{display:flex;color:red}.card.on{color:blue !important}.other{display:grid}#x{margin:1px}p{color:green}",
    );
    document.body.innerHTML = '<div class="card on" id="el"></div>';
    const el = document.getElementById("el");
    const computed = window.getComputedStyle(el);
    expect(computed.display).toBe("flex");
    expect(computed.color).toBe("blue");
    expect([...sheet.cssRules].map(pending)).toEqual([false, false, true, true, true]);
    el.className = "other";
    expect(window.getComputedStyle(el).display).toBe("grid");
    expect([...sheet.cssRules].map(pending)).toEqual([false, false, false, true, true]);
  });

  test("a rule with nothing in its block matches nothing and is never parsed", () => {
    const sheet = sheetOf(".card{}.card{ /* nothing */ }.card{color:red}");
    document.body.innerHTML = '<div class="card"></div>';
    expect(window.getComputedStyle(document.body.firstChild).color).toBe("red");
    expect([...sheet.cssRules].map(pending)).toEqual([true, false, false]);
    expect(sheet.cssRules[1].style.length).toBe(0);
  });

  test("insertRule and replaceSync put a flat block off too, and the cascade sees the rule", () => {
    const sheet = sheetOf(".a{color:red}");
    sheet.insertRule(".a{color:blue;margin:2px}", 1);
    expect(pending(sheet.cssRules[1])).toBe(true);
    document.body.innerHTML = '<div class="a"></div>';
    const computed = window.getComputedStyle(document.body.firstChild);
    expect(computed.color).toBe("blue");
    expect(computed.marginTop).toBe("2px");
    const constructed = new window.CSSStyleSheet();
    constructed.replaceSync(".a{color:green}");
    document.adoptedStyleSheets = [constructed];
    expect(pending(constructed.cssRules[0])).toBe(true);
    expect(window.getComputedStyle(document.body.firstChild).color).toBe("green");
  });

  test("cssText serializes the same before or after accessing style and preserves declarations when reparsed", () => {
    const css =
      '.a{color:red;margin:0 auto!important}.b{content:"}";border:1px solid}@media (min-width:1px){.c{padding:1px}}';
    const text = (sheet: Any) => [...sheet.cssRules].map((r: Any) => r.cssText).join("\n");
    const lazy = sheetOf(css);
    const touched = sheetOf(css);
    const styleRules = (sheet: Any) => {
      const [a, b, media] = sheet.cssRules;
      return [a, b, media.cssRules[0]];
    };
    expect(styleRules(lazy).map(pending)).toEqual([true, true, true]);
    const touchedRules = styleRules(touched);
    for (const rule of touchedRules) void rule.style.length;
    expect(touchedRules.map(pending)).toEqual([false, false, false]);
    const serialized = text(lazy);
    expect(serialized).toBe(`.a { color: red; margin: 0px auto !important; }
.b { content: "}"; border: 1px solid; }
@media (min-width: 1px) {
  .c { padding: 1px; }
}`);
    expect(text(touched)).toBe(serialized);

    const reparsed = sheetOf(serialized);
    const [a, b, media] = reparsed.cssRules;
    const [c] = media.cssRules;
    expect([a.selectorText, b.selectorText, c.selectorText]).toEqual([".a", ".b", ".c"]);
    expect(media.conditionText).toBe("(min-width: 1px)");
    expect(a.style.color).toBe("red");
    expect(a.style.margin).toBe("0px auto");
    expect(a.style.getPropertyPriority("margin")).toBe("important");
    expect(b.style.content).toBe('"}"');
    expect(b.style.border).toBe("1px solid");
    expect(c.style.padding).toBe("1px");
  });
});

/**
 * Which display, visibility, ... rules a lookup has to look at is read from the text of a block nobody has parsed
 * (cssom.ts `rawHotPropMask`). The parsed block is the reference: a property only the text claims costs a look, one
 * the text misses is a wrong computed style.
 */
describe("the properties a block may declare, read from its text — https://drafts.csswg.org/css-syntax-3/#consume-comment", () => {
  const sheet: Any = new (createWindow() as Any).CSSStyleSheet();
  /** The mask read from the text of a block, and the one its declarations give. */
  const masks = (block: string): { text: number; parsed: number } => {
    sheet.replaceSync(`.t{${block}}`);
    const [rule] = sheet.cssRules;
    expect(rule[$blockText]).toBe(block);
    const text = rule._hotPropMask();
    void rule.style;
    return { text, parsed: rule._hotPropMask() };
  };

  test.each([
    ["/* brand */--brand:#06c", 0],
    ["/* don't */color:red;/* it's \"quoted */padding:0", 0],
    ["/* Note: the display of this: none */color:red", 0],
    ["color:red/* { @media } */", 0],
    ["/***/color:red/**/", 0],
    ["/* a */visibility:hidden", HOT_VISIBILITY],
    ["/* a */ /* b */visibility/* c */ /* d **/\n:hidden", HOT_VISIBILITY],
    ["margin/**/:0;/**/MARGIN-LEFT/**/:0", HOT_MARGIN],
    ["/* a */display:block;/* b */color:red", HOT_DISPLAY],
    ["display/* none */:block", HOT_DISPLAY],
    ["display:/* block */none/* block */!important", HOT_DISPLAY | HOT_DISPLAY_NONE],
    ["dis/**/play:none", 0],
    ["display/**/-x:none", 0],
    ['content:"/*";color:red', 0],
    ["background:url(a/*b);color:red", 0],
  ])("`%s`: what the block declares and nothing else", (block, expected) => {
    expect(masks(block)).toEqual({ text: expected, parsed: expected });
  });

  test.each([
    'content:"/*";display:none;content:"*/"',
    "content:'/*';display/**/:none;content:'*/'",
    'content:"\'/*";display:none;content:"*/\'"',
    'content:" margin/*";display:none;content:"*/ : "',
    "background:url(a/*b);display:none;color:red/* */",
    'background:url("/*");display:none;background:url("*/")',
    'content:"/* visibility:";display:none;content:"*/ :"',
    "/* ' */display:none;/* ' */",
    "/* url( */display:none;/* ) */",
    // `curl(` starts a function, so its "/*" starts a comment and the quote in it no string.
    'x:curl(/*)"*/);y:"/*";display:none;z:"*/',
    "display:/* ; */none",
    "display:block/* ; */;display:none",
  ])("`%s`: display: none is not missed", (block) => {
    const { text, parsed } = masks(block);
    expect(parsed).toBe(HOT_DISPLAY | HOT_DISPLAY_NONE);
    expect(text & parsed).toBe(parsed);
  });

  test("all, which sets every property but direction, is read with a comment before its colon", () => {
    expect(masks("/**/all/**/:unset")).toEqual({ text: HOT_ALL, parsed: HOT_ALL & ~HOT_DIRECTION });
  });

  test("a run of comments after a property name that is a value is read once", () => {
    const block = `transition:all ${"/* a */\n".repeat(5000)}.2s`;
    expect(masks(block)).toEqual({ text: 0, parsed: 0 });
  });

  test.each([1, 2, 3, 4])("no property is missed in 20,000 random blocks, seed %i", (seed) => {
    const PIECES = [
      '/*~*/~/*~*/~/*~*/~/**/~/*;*/~/*\'*/~/*"*/~"~"~\'~\'~"/*"~"*/"~\'/*\'~url(~curl(~url(/*)~url(*/)~(~)~)~[~]',
      ";~;~;~;~:~:~/~*~!~,~-~ ~ ~\n~\t~x~--x~color~none~block~hidden~0~red~!important",
      "display~DISPLAY~visibility~margin~margin-left~opacity~all",
      "display:none~display:block~visibility:hidden~;display:none;~;opacity:0;~;margin:0;~;all:unset;",
    ].flatMap((pieces) => pieces.split("~"));
    let state = seed;
    const pick = (n: number) => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 16) % n;
    const blocks = Array.from({ length: 20000 }, () =>
      Array.from({ length: 2 + pick(14) }, () => PIECES[pick(PIECES.length)]).join(""),
    ).filter((block) => flatBlockEnd(`${block}}`, 0) === block.length);
    // A block in which the parser finds a declaration to miss, next to a comment or something like one.
    const telling = blocks.filter((block) => block.includes("/*") && masks(block).parsed !== 0);
    expect(telling.length).toBeGreaterThan(900);
    const missed = blocks.filter((block) => {
      const { text, parsed } = masks(block);
      return (text & parsed) !== parsed;
    });
    expect(missed).toEqual([]);
  });

  test.each([
    ["/* off */display:none", false],
    ["display/* off */:none", false],
    ["display:/* off */none", false],
    ['content:"/*";display:none;content:"*/"', false],
    ["/* off */visibility:hidden", false],
    ["/* display:none */color:red", true],
    ["/* on */display:block", true],
  ])("a button whose rule is `%s` is visible: %s", (block, visible) => {
    const { document }: Any = createWindow();
    // The first rule matches the button too, so its own comment must not get in the way.
    document.head.innerHTML = `<style>*{/* reset */margin:0}.t{${block}}</style>`;
    document.body.innerHTML = '<button class="t">Save</button>';
    const button = document.querySelector("button");
    expect(queryAllByRole(document.body, "button")).toEqual([button].slice(Number(!visible)));
    const context: Any = { isNot: false, utils: { matcherHint: () => "", printReceived: String } };
    expect((matchers as Any).toBeVisible.call(context, button).pass).toBe(visible);
  });
});
