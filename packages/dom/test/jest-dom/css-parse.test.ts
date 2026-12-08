/**
 * toHaveStyle's CSS-text parser (src/css-parse.ts) against the one it replaces: upstream jest-dom's
 * parseCSS runs @adobe/css-tools@4.5.0's `parse(`selector { ${css} }`, { silent: true })` and reads
 * the first rule's declarations or the first parse error. Each case runs both and compares.
 *
 * Upstream: https://github.com/testing-library/jest-dom/blob/v7.0.1/src/utils.js (parseCSS)
 * css-tools: https://github.com/adobe/css-tools/blob/d7ab9c4ea14f40c2abe07d0252ad320b516844f9/src/parse/index.ts
 */
import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import * as stock from "@testing-library/jest-dom/matchers";
import { CSSParseError, parseDeclarations } from "../../src/jest-dom/css-parse.ts";
import * as ours from "../../src/jest-dom/matchers.ts";

declare const document: any;

// css-tools, as the comparison package @testing-library/jest-dom resolves it.
const resolve = createRequire(import.meta.url).resolve;
const cssTools = createRequire(resolve("@testing-library/jest-dom"))("@adobe/css-tools") as {
  parse(
    css: string,
    options: { silent: boolean },
  ): {
    stylesheet: {
      parsingErrors: Array<{ reason: string; line: number }>;
      rules: Array<{ declarations: Array<{ type: string; property: string; value: string }> }>;
    };
  };
};

/** Upstream parseCSS's result, with the error as `{ reason, line }`. */
function upstream(css: string): unknown {
  const ast = cssTools.parse(`selector { ${css} }`, { silent: true }).stylesheet;
  if (ast.parsingErrors.length > 0) {
    const { reason, line } = ast.parsingErrors[0];
    return { reason, line };
  }
  return ast.rules[0].declarations
    .filter((d) => d.type === "declaration")
    .reduce((obj, { property, value }) => Object.assign(obj, { [property]: value }), {});
}

function ported(css: string): unknown {
  try {
    return parseDeclarations(css);
  } catch (error) {
    if (!(error instanceof CSSParseError)) throw error;
    return { reason: error.reason, line: error.line };
  }
}

describe("parseDeclarations — css-tools 4.5.0 parse() of `selector { css }`, as upstream parseCSS reads it", () => {
  test.each([
    // Well-formed declarations.
    "color: red",
    "color: red;",
    "  color : red ;  display:none",
    "Color: Red",
    "color: red; color: blue",
    "color: red;;;display:none",
    "",
    "   ",
    ";",
    "color: rgb(1, 2, 3)",
    "width: calc(100% - (2 * 1px))",
    "grid-template-areas: 'a b' 'c d'",
    'font-family: "Helvetica Neue", Arial',
    "transition: opacity 0.2s ease-out, top 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)",
    "-webkit-box-shadow: 0 0 1px red",
    "--x: 1px",
    "--x:  a  b ",
    // `!important` stays in the value, spelled as written.
    "color: red !important",
    "color: red!important",
    "margin: 0 auto !IMPORTANT",
    // Comments are stripped after trimming, inside strings too; an unterminated one runs to the end.
    "color: /* c */ red",
    "content: '/* x */'",
    "co/**/lor: red",
    "color: red /* unterminated",
    // Quotes, parentheses and escapes hide ";" and "}".
    'content: "a;b"',
    "content: 'a}b'",
    "background: url(a;b)",
    "background: url('a;b')",
    "content: '\\'' ; color: red",
    "content: a\\;b",
    // css-tools' property characters: `[-#/*\\\w]` plus an optional `[…]` suffix.
    "*zoom: 1",
    "_color: red",
    "1color: red",
    "#color: red",
    "a[b]: c",
    "a[B]: c",
    // Empty values.
    "color:",
    "color: ;",
    // A missing ";" runs the value into the next line.
    "color: red\n  display: none",
    // Where parsePlain (the fast path) hands over to the full parser.
    "width: calc((100% - 2px) / 2); color: red",
    "color: rgb(1, 2, 3; display: none",
    "color: red); display: none",
    "color: red;\n\n  display: none　",
    "__proto__: red; color: blue",
    "color:red;font-weight bold",
    "a-b_c: 1; -x: 2; 3: 4",
    // Nested rules and generic at-rules are parsed and skipped.
    "a { color: red }",
    "color: blue; a { color: red } display: none",
    "@foo bar { color: red }",
    "@foo bar; color: red",
    "color: red } div { display: none",
    "--x: {a:b}",
    "(a); color: red",
    // Errors, with css-tools' reason and line.
    "color",
    "font-weight bold",
    "color red; display: none",
    "color: red;\n\nfont-weight bold",
    ":red",
    "color: red }",
    "color: red {",
    "/* unterminated",
    'content: "unterminated',
    "color: (red",
    "{ color: red }",
    "@foo { color: red",
    // What upstream's `${css}` makes of non-strings.
    "undefined",
    "1",
    "true",
    '() => "color: red"',
  ])("%j parses as upstream does", (css) => {
    expect(ported(css)).toEqual(upstream(css));
  });

  test("random strings of CSS punctuation, names and whitespace parse as upstream does", () => {
    expect(fuzzMismatches(20_000)).toEqual([]);
  });

  // css-tools parses @media, @keyframes and its other named at-rules with their own regexps;
  // ours parses every at-rule as its generic one does (see src/css-parse.ts).
  test("a malformed named at-rule is parsed as a generic one", () => {
    expect(ported("@media")).toEqual({});
    expect(upstream("@media")).toEqual({ reason: "@media missing '{'", line: 1 });
  });
});

describe("toHaveStyle — https://github.com/testing-library/jest-dom/blob/v7.0.1/README.md#tohavestyle", () => {
  const ctx = {
    isNot: false,
    utils: { matcherHint: () => "", diff: () => "", printReceived: String, RECEIVED_COLOR: String },
  } as any;

  test.each([
    ["color: red;\n\nfont-weight bold", "Syntax error parsing expected css: property missing ':' on line: 3"],
    ["color: red }", "Syntax error parsing expected css: extra '}' on line: 1"],
    ["/* unterminated", "Syntax error parsing expected css: End of comment missing on line: 1"],
  ])("malformed %j throws upstream's message", (css, message) => {
    const element = document.createElement("div");

    expect(() => (ours.toHaveStyle as any).call(ctx, element, css)).toThrow(message);
    expect(() => (stock.toHaveStyle as any).call(ctx, element, css)).toThrow(message);
  });
});

// Seeded so a failure reproduces; "@media" and the other named at-rules are left out (see above).
const PIECES = [
  "a",
  "color",
  "*",
  "-",
  "#",
  "/",
  "\\",
  ":",
  ";",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  "x]",
  "[a]",
  "'",
  '"',
  "/*",
  "*/",
  " ",
  "\n",
  "\t",
  "@",
  "@x",
  "!important",
  "red",
  "1",
  "_",
  " ",
  "url(",
  ",",
  "div",
];

function fuzzMismatches(count: number): Array<{ css: string; upstream: unknown; ported: unknown }> {
  let seed = 1;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const mismatches: Array<{ css: string; upstream: unknown; ported: unknown }> = [];
  for (let n = 0; n < count; n++) {
    let css = "";
    const length = 1 + Math.floor(random() * 10);
    for (let i = 0; i < length; i++) css += PIECES[Math.floor(random() * PIECES.length)];
    const a = upstream(css);
    const b = ported(css);
    if (JSON.stringify(a) !== JSON.stringify(b)) mismatches.push({ css, upstream: a, ported: b });
  }
  return mismatches;
}
