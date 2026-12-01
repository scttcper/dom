/**
 * CSSOM common serializing idioms: "serialize a string" and "serialize an identifier", through the
 * public surfaces that use them.
 *
 * Specs:
 *   CSSOM §2.1 Common serializing idioms — https://drafts.csswg.org/cssom/#common-serializing-idioms
 *     serialize a string — https://drafts.csswg.org/cssom/#serialize-a-string
 *     serialize an identifier — https://drafts.csswg.org/cssom/#serialize-an-identifier
 *     escape a character as code point — https://drafts.csswg.org/cssom/#escape-a-character-as-code-point
 *     serialize a URL — https://drafts.csswg.org/cssom/#serialize-a-url
 *   CSSOM §6.7.2 serialize a simple selector (attribute value) — https://drafts.csswg.org/cssom/#serialize-a-simple-selector
 *   CSSOM §6.7 CSS.escape() — https://drafts.csswg.org/cssom/#dom-css-escape
 *   CSS Content 3 content — https://drafts.csswg.org/css-content-3/#content-property
 *   CSS Fonts 4 font-family — https://drafts.csswg.org/css-fonts-4/#font-family-prop
 *
 * "serialize a string" is reached through an attribute selector's value in
 * CSSStyleRule.selectorText, a <string> in `content`, a quoted family name in `font-family` and
 * url() in `background-image`. Those inputs go through the CSS tokenizer, so they are written with
 * CSS escapes (`\7f ` is U+007F, https://drafts.csswg.org/css-syntax-3/#consume-escaped-code-point).
 * U+0000 cannot reach the algorithm that way (a literal NUL and `\0` both decode to U+FFFD), and a
 * lone surrogate should not either (CSS Syntax input preprocessing replaces it, as jsdom does), so
 * those steps are pinned on the exported function directly.
 * "serialize an identifier" is reached through CSS.escape(), which takes any string.
 *
 * Every public-surface case is a differential: jsdom 31 serializes these the spec way too, so the
 * same scenario runs on ours and on jsdom and both must equal the spec's output.
 */
import { beforeEach, describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import { createWindow, type Window } from "@ctrl/dom";
import { serializeString } from "../../src/selectors/serialize.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let window: Window;
beforeEach(() => {
  window = createWindow();
});

const jsdomWindow = new JSDOM("<!doctype html><head></head>").window;

/** Runs `fn` on our window and on jsdom's; returns both results. */
function onBoth<R>(fn: (win: any) => R): { "ctrl-dom": R; jsdom: R } {
  return { "ctrl-dom": fn(window), jsdom: fn(jsdomWindow) };
}

function both<R>(value: R): { "ctrl-dom": R; jsdom: R } {
  return { "ctrl-dom": value, jsdom: value };
}

/** selectorText of `[a=<value>] {}` inserted into a fresh <style> sheet. */
function attributeSelectorText(win: any, value: string): string {
  const style = win.document.createElement("style");
  win.document.head.appendChild(style);
  style.sheet.insertRule(`[a=${value}] {}`, 0);
  return style.sheet.cssRules[0].selectorText;
}

/** Specified value of `property` after setProperty on a fresh inline style. */
function declaredValue(win: any, property: string, value: string): string {
  const el = win.document.createElement("div");
  el.style.setProperty(property, value);
  return el.style.getPropertyValue(property);
}

// [algorithm step, CSS <string> source, serialization]. The serialization is the spec's output for
// the string the source decodes to.
const STRING_STEPS: [string, string, string][] = [
  ["no character needs escaping: the string itself between double quotes", String.raw`"abc"`, String.raw`"abc"`],
  ["the empty string serializes as two double quotes", String.raw`""`, String.raw`""`],
  ["a single-quoted source is serialized with double quotes", String.raw`'abc'`, String.raw`"abc"`],
  [
    "' and other ASCII punctuation and spaces are the character itself",
    `"it's <a&b> {c}; #!/?=*+~|^$@%()[],.:"`,
    `"it's <a&b> {c}; #!/?=*+~|^$@%()[],.:"`,
  ],
  ["' after an escaped character is still the character itself", String.raw`"\"it's"`, String.raw`"\"it's"`],
  ["non-ASCII (U+0080, Latin-1, BMP, astral) is the character itself", String.raw`"\80 é中😀"`, '"\u0080é中😀"'],
  ["U+0001 is escaped as code point: \\1 followed by a space", String.raw`"\1"`, String.raw`"\1 "`],
  ["U+0009 TAB written literally is escaped as code point: \\9 ", '"a\tb"', String.raw`"a\9 b"`],
  ["U+000A is escaped as code point: \\a ", String.raw`"\a"`, String.raw`"\a "`],
  ["U+000D is escaped as code point in lowercase hex: \\d ", String.raw`"\D"`, String.raw`"\d "`],
  ["U+001F is escaped as code point in lowercase hex: \\1f ", String.raw`"\1F"`, String.raw`"\1f "`],
  ["U+0020, after the control range, is the character itself", String.raw`"\20"`, '" "'],
  ["U+007F DELETE is escaped as code point: \\7f ", String.raw`"\7f"`, String.raw`"\7f "`],
  ['" (U+0022) is the escaped character \\"', `'"'`, String.raw`"\""`],
  ["\\ (U+005C) is the escaped character \\\\", String.raw`"\\"`, String.raw`"\\"`],
  ["an escape at the first position keeps the text after it", String.raw`"\7f abc"`, String.raw`"\7f abc"`],
  ["an escape in the middle keeps the text before and after it", String.raw`"ab\7f cd"`, String.raw`"ab\7f cd"`],
  ["an escape at the last position keeps the text before it", String.raw`"abc\7f"`, String.raw`"abc\7f "`],
  ["\\ at the first, middle and last position", String.raw`"\\a\\b\\"`, String.raw`"\\a\\b\\"`],
  ['" at the first, middle and last position', `'"a"b"'`, String.raw`"\"a\"b\""`],
  ["\\ as the only character needing an escape, in the middle", String.raw`"a\\b"`, String.raw`"a\\b"`],
  ["two escapes in a row (code point then code point)", String.raw`"\1\7f"`, String.raw`"\1 \7f "`],
  ['two escapes in a row (" then \\)', String.raw`"\"\\"`, String.raw`"\"\\"`],
  ["two escapes with text between them keep that text", String.raw`"\1 abc\7f"`, String.raw`"\1 abc\7f "`],
  ["two escaped characters with text between them keep that text", String.raw`"a\\bc\"d"`, String.raw`"a\\bc\"d"`],
  ["text after the last escape is kept", String.raw`"head\"tail"`, String.raw`"head\"tail"`],
  ["non-ASCII after an escape is the character itself", String.raw`"\1 é😀"`, '"\\1 é😀"'],
  [
    "a long string with many escapes of every kind",
    `"${String.raw`ab\"\\\1 c\7f d\1f `.repeat(64)}"`,
    `"${String.raw`ab\"\\\1 c\7f d\1f `.repeat(64)}"`,
  ],
];

describe("serialize a string — https://drafts.csswg.org/cssom/#serialize-a-string", () => {
  describe("attribute selector value in selectorText — https://drafts.csswg.org/cssom/#serialize-a-simple-selector", () => {
    test.each(STRING_STEPS)("%s: [a=%s] → value %s", (_step, source, serialized) => {
      expect(onBoth((win) => attributeSelectorText(win, source))).toEqual(both(`[a=${serialized}]`));
    });
  });

  describe("<string> in content — https://drafts.csswg.org/css-content-3/#content-property", () => {
    test.each(STRING_STEPS)("%s: content: %s → %s", (_step, source, serialized) => {
      expect(onBoth((win) => declaredValue(win, "content", source))).toEqual(both(serialized));
    });
  });

  describe("quoted family name in font-family — https://drafts.csswg.org/css-fonts-4/#font-family-prop", () => {
    // A family name that would not read back as identifiers stays a string.
    test.each([
      ["U+0001 is escaped as code point", String.raw`"a\1 b"`, String.raw`"a\1 b"`],
      ["U+007F is escaped as code point", String.raw`"a\7f"`, String.raw`"a\7f "`],
      ['" is the escaped character', `'x"y'`, String.raw`"x\"y"`],
      ["\\ is the escaped character", String.raw`"x\\y"`, String.raw`"x\\y"`],
      [
        "two escapes with text between them, then text after the last",
        String.raw`"\"mid\\end"`,
        String.raw`"\"mid\\end"`,
      ],
    ])("%s: font-family: %s → %s", (_step, source, serialized) => {
      expect(onBoth((win) => declaredValue(win, "font-family", source))).toEqual(both(serialized));
    });
  });

  describe("url() — https://drafts.csswg.org/cssom/#serialize-a-url", () => {
    // serialize a URL is "url(" + serialize a string + ")", for quoted and unquoted sources alike.
    test.each([
      ["no character needs escaping", String.raw`url(a.png)`, String.raw`url("a.png")`],
      ["the empty URL", String.raw`url("")`, String.raw`url("")`],
      ["U+007F in an unquoted url is escaped as code point", String.raw`url(a\7f b)`, String.raw`url("a\7f b")`],
      ['" and \\ in a quoted url are escaped characters', String.raw`url("a\"b\\c")`, String.raw`url("a\"b\\c")`],
      [
        "two escapes with text between them, then text after the last",
        String.raw`url("\1 mid\7f end")`,
        String.raw`url("\1 mid\7f end")`,
      ],
    ])("%s: background-image: %s → %s", (_step, source, serialized) => {
      expect(onBoth((win) => declaredValue(win, "background-image", source))).toEqual(both(serialized));
    });
  });

  describe("steps no CSS source can reach, on the exported serializeString — https://drafts.csswg.org/cssom/#serialize-a-string", () => {
    // NUL is replaced while tokenizing, so it never reaches serialize a string through parsing.
    test.each([
      ["NULL (U+0000) alone becomes U+FFFD", "\0", '"\ufffd"'],
      ["NULL at the first position becomes U+FFFD", "\0ab", '"\ufffdab"'],
      ["NULL in the middle becomes U+FFFD", "a\0b", '"a\ufffdb"'],
      ["NULL at the last position becomes U+FFFD", "ab\0", '"ab\ufffd"'],
      ["NULL after an escape becomes U+FFFD", "\x01\0x", '"\\1 \ufffdx"'],
      ["NULL before an escape becomes U+FFFD", "\0\x7f", '"\ufffd\\7f "'],
      ["a lone high surrogate is the character itself", "a\ud800b", '"a\ud800b"'],
      ["a lone low surrogate after an escape is the character itself", '"\udc00', '"\\"\udc00"'],
    ])("%s: %j → %j", (_step, input, serialized) => {
      expect(serializeString(input)).toBe(serialized);
    });
  });
});

describe("serialize an identifier (CSS.escape) — https://drafts.csswg.org/cssom/#serialize-an-identifier", () => {
  test.each([
    ["the empty string serializes as the empty string", "", ""],
    ["no character needs escaping: the identifier itself", "a-b_C9", "a-b_C9"],
    ["NULL (U+0000) alone becomes U+FFFD", "\0", "\ufffd"],
    ["NULL at the first position becomes U+FFFD", "\0a", "\ufffda"],
    ["NULL in the middle becomes U+FFFD", "a\0b", "a\ufffdb"],
    ["NULL at the last position becomes U+FFFD", "ab\0", "ab\ufffd"],
    ["U+0001 is escaped as code point with a trailing space", "\x01a", "\\1 a"],
    ["U+001F is escaped as code point in lowercase hex with a trailing space", "a\x1fb", "a\\1f b"],
    ["U+0001 to U+001F are each escaped as code point", "\x01\x09\x0a\x1f", "\\1 \\9 \\a \\1f "],
    ["U+007F is escaped as code point with a trailing space", "a\x7f", "a\\7f "],
    ["a leading digit is escaped as code point", "0a", "\\30 a"],
    ["a lone leading digit is escaped as code point", "9", "\\39 "],
    ["a digit that is not first is the character itself", "a1", "a1"],
    ["a leading digit then an unsafe character: both escaped", "1!", "\\31 \\!"],
    ["U+0080 is the character itself", "\x80", "\x80"],
    ["non-ASCII BMP and astral characters are the character itself", "é中😀", "é中😀"],
    ["a lone surrogate is the character itself", "a\ud800", "a\ud800"],
    ["non-ASCII after an escaped character is the character itself", "!é😀", "\\!é😀"],
    ["a lone surrogate after an escaped character is the character itself", "!\udc00", "\\!\udc00"],
    ["a lone - is the escaped character \\-", "-", "\\-"],
    ["- followed by a digit: the digit is escaped as code point", "-1a", "-\\31 a"],
    ["- followed by -, a letter or _ is the identifier itself", "--a-_", "--a-_"],
    ["an unsafe character right after a leading - is the escaped character", "-!", "-\\!"],
    ["a space right after a leading - is the escaped character", "- a", "-\\ a"],
    ["a control right after a leading - is escaped as code point", "-\x01", "-\\1 "],
    ["two unsafe characters in a row are each escaped", "a!!b", "a\\!\\!b"],
    ["two code point escapes in a row", "a\x01\x02", "a\\1 \\2 "],
    ["text between two escapes is kept", "!ab!", "\\!ab\\!"],
    ["an unsafe character as the last character", "ab!", "ab\\!"],
    ["an unsafe character as the first character", "!ab", "\\!ab"],
    [
      "other ASCII punctuation is the escaped character",
      " !\"#$%&'()*+,./:;<=>?@[\\]^`{|}~",
      "\\ \\!\\\"\\#\\$\\%\\&\\'\\(\\)\\*\\+\\,\\.\\/\\:\\;\\<\\=\\>\\?\\@\\[\\\\\\]\\^\\`\\{\\|\\}\\~",
    ],
  ])("%s: %j → %j", (_step, input, serialized) => {
    expect(onBoth((win) => win.CSS.escape(input))).toEqual(both(serialized));
  });
});
