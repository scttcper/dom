// toHaveStyle's CSS-text parser: a port of the parts of @adobe/css-tools@4.5.0 that jest-dom's
// `parse(`selector { ${css} }`, { silent: true })` reaches, returning what upstream's parseCSS
// reads from the AST (the first rule's declarations, or the first parse error).
// https://github.com/adobe/css-tools/blob/d7ab9c4ea14f40c2abe07d0252ad320b516844f9/src/parse/index.ts
// https://github.com/adobe/css-tools/blob/d7ab9c4ea14f40c2abe07d0252ad320b516844f9/src/utils/stringSearch.ts
// css-tools is MIT, Copyright (c) 2012 TJ Holowaychuk, (c) 2022 Jean-Philippe Zolesio.
//
// This is css-tools' grammar, not CSS Syntax's: it is what upstream jest-dom parses expected
// styles with, so values (`*zoom`, comments, `!important` spacing) and error reasons match.
// Differences from css-tools, none reachable from ordinary CSS text:
// - Parsing stops at the first error; upstream only reports `parsingErrors[0]`.
// - Every nested at-rule goes through css-tools' generic at-rule parser (atGeneric), not its
//   per-name ones (@media, @keyframes, …), whose malformed-input errors differ.
// - No "Too many escaping" error after 10,000 escapes, parentheses or quotes in one search.

/** The first error css-tools would report: its `reason` and `line`. */
export class CSSParseError {
  declare reason: string;
  declare line: number;

  constructor(reason: string, line: number) {
    this.reason = reason;
    this.line = line;
  }
}

// css-tools strips comments from properties and values with this, unterminated ones included.
const COMMENT = /\/\*[^]*?(?:\*\/|$)/g;

const BACKSLASH = 0x5c;
const LPAREN = 0x28;
const RPAREN = 0x29;
const DQUOTE = 0x22;
const SQUOTE = 0x27;
const SEMI = 0x3b;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const AT = 0x40;
const SLASH = 0x2f;
const STAR = 0x2a;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const COLON = 0x3a;

const NON_ASCII_SPACE = /\s/;

/** RegExp `\s` (= what String.prototype.trim strips). */
function isSpace(c: number): boolean {
  if (c <= 0x20) return c === 0x20 || (c >= 0x09 && c <= 0x0d);
  return c >= 0xa0 && NON_ASCII_SPACE.test(String.fromCharCode(c));
}

/** RegExp `\w` and `-`. */
function isNameChar(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || c === 0x2d;
}

/** css-tools' property characters: `[-#/*\\\w]`. */
function isPropertyChar(c: number): boolean {
  return isNameChar(c) || c === 0x23 || c === SLASH || c === STAR || c === BACKSLASH;
}

/** `[0-9a-z_-]`, the characters of a property's `[…]` suffix. */
function isSuffixChar(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || c === 0x2d;
}

/**
 * indexOfArrayWithBracketAndQuoteSupport: the first `a` or `b` (-1: none) at or after `from` that is
 * not escaped and not inside parentheses or quotes. -1 when none, or when a parenthesis or quote
 * opened before it never closes.
 */
function findOutside(src: string, from: number, a: number, b: number): number {
  const length = src.length;
  let i = from;
  while (i < length) {
    const c = src.charCodeAt(i);
    if (c === a || c === b) return i;
    if (c === BACKSLASH) {
      i += 2;
    } else if (c === LPAREN) {
      const end = findOutside(src, i + 1, RPAREN, -1);
      if (end === -1) return -1;
      i = end + 1;
    } else if (c === DQUOTE || c === SQUOTE) {
      const end = findQuoteEnd(src, i + 1, c);
      if (end === -1) return -1;
      i = end + 1;
    } else {
      i++;
    }
  }
  return -1;
}

/** indexOfArrayNonEscaped for one quote character. */
function findQuoteEnd(src: string, from: number, quote: number): number {
  const length = src.length;
  let i = from;
  while (i < length) {
    const c = src.charCodeAt(i);
    if (c === quote) return i;
    i += c === BACKSLASH ? 2 : 1;
  }
  return -1;
}

function stripComments(text: string): string {
  return text.includes("/*") ? text.replace(COMMENT, "") : text;
}

class Parser {
  declare src: string;
  declare pos: number;

  constructor(src: string) {
    this.src = src;
    this.pos = 0;
  }

  fail(reason: string): never {
    let line = 1;
    const src = this.src;
    for (let i = src.indexOf("\n"); i !== -1 && i < this.pos; i = src.indexOf("\n", i + 1)) line++;
    throw new CSSParseError(reason, line);
  }

  whitespace(): void {
    const src = this.src;
    let pos = this.pos;
    while (pos < src.length && isSpace(src.charCodeAt(pos))) pos++;
    this.pos = pos;
  }

  /** comments(): skips comments and the whitespace after each. */
  comments(): void {
    const src = this.src;
    while (src.charCodeAt(this.pos) === SLASH && src.charCodeAt(this.pos + 1) === STAR) {
      const end = src.indexOf("*/", this.pos + 2);
      if (end === -1) this.fail("End of comment missing");
      this.pos = end + 2;
      this.whitespace();
    }
  }

  /** stylesheet() → rules(): the first rule's declarations go to `out`. */
  stylesheet(out: Record<string, string>): void {
    const src = this.src;
    this.whitespace();
    this.comments();
    let first: Record<string, string> | null = out;
    while (this.pos < src.length) {
      const c = src.charCodeAt(this.pos);
      if (c === RBRACE) this.fail("extra '}'");
      if (!(c === AT && this.atRule())) this.rule(first);
      first = null;
      this.comments();
    }
  }

  /** rule(): selector, then ruleBody(); a rule without a selector is an error. */
  rule(out: Record<string, string> | null): void {
    const brace = findOutside(this.src, this.pos, LBRACE, -1);
    if (brace === -1 || brace === this.pos) this.fail("selector missing");
    // selector() consumes up to the "{"; ruleBody()'s open() then always succeeds.
    this.pos = brace + 1;
    this.whitespace();
    this.comments();
    this.items(out);
    if (this.src.charCodeAt(this.pos) !== RBRACE) this.fail("missing '}'");
    this.pos++;
    this.whitespace();
  }

  /** The loop shared by ruleBody() and rulesOrDeclarations(), up to a "}" or the end. */
  items(out: Record<string, string> | null): void {
    const src = this.src;
    while (this.pos < src.length && src.charCodeAt(this.pos) !== RBRACE) {
      if (src.charCodeAt(this.pos) === AT && this.atRule()) {
        this.comments();
        continue;
      }
      if (this.looksLikeNestedRule()) {
        this.rule(null);
        this.comments();
        continue;
      }
      if (this.declaration(out)) {
        this.comments();
        continue;
      }
      // Silent-mode recovery: skip to the next ";" when it comes before any "}".
      const semi = src.indexOf(";", this.pos);
      const brace = src.indexOf("}", this.pos);
      if (semi !== -1 && (brace === -1 || semi < brace)) {
        this.pos = semi + 1;
        this.whitespace();
        this.comments();
        continue;
      }
      break;
    }
  }

  /** looksLikeNestedRule(): a "{" comes before any ";" and "}". */
  looksLikeNestedRule(): boolean {
    const src = this.src;
    if (src.indexOf("{", this.pos) === -1) return false;
    const brace = findOutside(src, this.pos, LBRACE, -1);
    if (brace === -1) return false;
    const semi = findOutside(src, this.pos, SEMI, -1);
    if (semi !== -1 && semi < brace) return false;
    const close = findOutside(src, this.pos, RBRACE, -1);
    return close === -1 || close > brace;
  }

  /** atGeneric(): `@name prelude { … }` or `@name prelude;`. False when no name follows "@". */
  atRule(): boolean {
    const src = this.src;
    let i = this.pos + 1;
    while (i < src.length && isNameChar(src.charCodeAt(i))) i++;
    if (i === this.pos + 1) return false;
    const name = src.slice(this.pos + 1, i);
    this.pos = i;
    this.whitespace();
    const preludeEnd = findOutside(src, this.pos, LBRACE, SEMI);
    if (preludeEnd > this.pos) this.pos = preludeEnd;
    if (src.charCodeAt(this.pos) === LBRACE) {
      this.pos++;
      this.whitespace();
      this.comments();
      this.items(null);
      if (src.charCodeAt(this.pos) !== RBRACE) this.fail(`@${name} missing '}'`);
      this.pos++;
    } else {
      this.pos = skipSemis(src, this.pos);
    }
    this.whitespace();
    return true;
  }

  /** declaration(): false (nothing consumed) when no property starts here. */
  declaration(out: Record<string, string> | null): boolean {
    const src = this.src;
    const start = this.pos;
    // /^(\*?[-#/*\\\w]+(\[[0-9a-z_-]+\])?)\s*/
    let i = start;
    while (i < src.length && isPropertyChar(src.charCodeAt(i))) i++;
    if (i === start) return false;
    if (src.charCodeAt(i) === LBRACKET) {
      let j = i + 1;
      while (j < src.length && isSuffixChar(src.charCodeAt(j))) j++;
      if (j > i + 1 && src.charCodeAt(j) === RBRACKET) i = j + 1;
    }
    const property = stripComments(src.slice(start, i));
    this.pos = i;
    this.whitespace();

    if (src.charCodeAt(this.pos) !== COLON) this.fail("property missing ':'");
    this.pos++;
    this.whitespace();

    let value = "";
    const end = findOutside(src, this.pos, SEMI, RBRACE);
    if (end !== -1) {
      value = stripComments(src.slice(this.pos, end).trim());
      this.pos = end;
    }
    this.pos = skipSemis(src, this.pos);

    // Upstream: `Object.assign(obj, { [property]: value })`, the same [[Set]] (`__proto__` included).
    if (out !== null) out[property] = value;
    return true;
  }
}

/**
 * Upstream jest-dom's parseCSS minus the error wrapping: the declarations of
 * `selector { ${css} }` as css-tools 4.5.0 parses them; throws CSSParseError on the first error.
 */
export function parseDeclarations(css: unknown): Record<string, string> {
  if (typeof css === "string") {
    const plain = parsePlain(css);
    if (plain !== null) return plain;
  }
  const out: Record<string, string> = {};
  new Parser(`selector { ${css} }`).stylesheet(out);
  return out;
}

/**
 * Fast path for `name: value; …` text, the usual toHaveStyle argument: what the Parser returns for
 * it, or null (take the Parser, which also reports every error) at anything else — a property
 * outside `[\w-]`, a value with quotes, `\`, `/`, braces, `@` or an unclosed parenthesis.
 * Parentheses hide ";" as in findOutside.
 */
function parsePlain(css: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  const length = css.length;
  let i = skipSemis(css, 0);
  while (i < length) {
    const start = i;
    while (i < length && isNameChar(css.charCodeAt(i))) i++;
    if (i === start) return null;
    const property = css.slice(start, i);
    while (i < length && isSpace(css.charCodeAt(i))) i++;
    if (css.charCodeAt(i) !== COLON) return null;
    const valueStart = ++i;
    let depth = 0;
    for (let c = 0; i < length && ((c = css.charCodeAt(i)) !== SEMI || depth > 0); i++) {
      if (c === LPAREN) depth++;
      else if (c === RPAREN) {
        if (depth > 0) depth--;
      } else if (
        c === DQUOTE ||
        c === SQUOTE ||
        c === BACKSLASH ||
        c === SLASH ||
        c === LBRACE ||
        c === RBRACE ||
        c === AT
      )
        return null;
    }
    if (depth > 0) return null;
    out[property] = css.slice(valueStart, i).trim();
    i = skipSemis(css, i);
  }
  return out;
}

/** The first index at or after `i` that is neither ";" nor whitespace. */
function skipSemis(src: string, i: number): number {
  for (let c = 0; i < src.length && ((c = src.charCodeAt(i)) === SEMI || isSpace(c)); i++);
  return i;
}
