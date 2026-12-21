// CSS math functions: parse, type-check, simplify and serialize specified values.
// https://drafts.csswg.org/css-values-4/#math
//
// A math function (calc(), min(), max(), clamp(), round(), mod(), rem(), abs(), sign(), the
// trigonometric and exponential functions) is parsed straight from its source text into a
// calculation tree (https://drafts.csswg.org/css-values-4/#parse-a-calculation), typed while it
// is built (https://drafts.csswg.org/css-values-4/#calc-type-checking, with types packed into
// one int so typing allocates nothing), simplified
// (https://drafts.csswg.org/css-values-4/#calc-simplification) and serialized
// (https://drafts.csswg.org/css-values-4/#serialize-a-math-function). Callers reach this module
// only for values that contain a math function, so other values pay nothing.
//
// Cheaper than the spec on purpose (docs/deviations.md "CSS values"):
// - Percentages are typed as «[ "percent" → 1 ]» whatever the property resolves them against;
//   adding them to another type applies the percent hint, so validity is the same.
// - Function arguments are evaluated only once all are numeric values of one unit
//   (`round(up, 10.4px, 1px)` → `calc(11px)`); min()/max() combine children of the same unit.
// - Products whose children all have canonical units are folded (`calc(10px / 2px)` → `5`);
//   other products only fold their numbers into one.
//
// Simplification follows jsdom's lib/jsdom/living/css/simplify.js where the spec leaves room
// (MIT, Copyright (c) 2010 Elijah Insua and the jsdom contributors).

import {
  CSSTokenizer,
  TK_COMMA,
  TK_DELIM,
  TK_DIMENSION,
  TK_EOF,
  TK_FUNCTION,
  TK_IDENT,
  TK_LBRACKET,
  TK_LPAREN,
  TK_NUMBER,
  TK_PERCENTAGE,
  TK_RBRACKET,
  TK_RPAREN,
  TK_WHITESPACE,
} from "./tokenizer.ts";
import { asciiLowercase } from "../nodes/attributes.ts";

// --- accepted result types -------------------------------------------------------------------

// The same bits as values.ts's G_LENGTH / G_PERCENT / G_NUMBER / G_INTEGER / G_TIME / G_ANGLE
// (which are defined from these), so a property grammar's mask passes straight through.
export const M_LENGTH = 1;
export const M_PERCENT = 2;
export const M_NUMBER = 4;
export const M_INTEGER = 8;
export const M_TIME = 32;
export const M_ANGLE = 64;
/** Any type a math function can resolve to (the property's grammar is unknown). */
export const M_ANY = 1 << 20;

// --- units -----------------------------------------------------------------------------------

// oxfmt-ignore
export const LENGTH_UNITS = new Set([
  "px", "em", "rem", "ex", "rex", "ch", "rch", "cap", "rcap", "ic", "ric", "lh", "rlh",
  "vw", "vh", "vi", "vb", "vmin", "vmax", "svw", "svh", "svi", "svb", "svmin", "svmax",
  "lvw", "lvh", "lvi", "lvb", "lvmin", "lvmax", "dvw", "dvh", "dvi", "dvb", "dvmin", "dvmax",
  "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax", "cm", "mm", "q", "in", "pt", "pc",
]);
export const TIME_UNITS = new Set(["s", "ms"]);
export const ANGLE_UNITS = new Set(["deg", "grad", "rad", "turn"]);

// Base types (https://drafts.csswg.org/css-typed-om-1/#cssnumericvalue-base-type), in the order
// of their nibbles in a packed type.
const B_LENGTH = 0;
const B_ANGLE = 1;
const B_TIME = 2;
const B_FREQUENCY = 3;
const B_RESOLUTION = 4;
const B_FLEX = 5;
const B_PERCENT = 6;

/** Canonical unit per base type (https://drafts.csswg.org/css-values-4/#canonical-unit). */
const CANONICAL = ["px", "deg", "s", "hz", "dppx", "fr", "%"];

function unitBase(unit: string): number {
  if (LENGTH_UNITS.has(unit)) return B_LENGTH;
  if (ANGLE_UNITS.has(unit)) return B_ANGLE;
  if (TIME_UNITS.has(unit)) return B_TIME;
  switch (unit) {
    case "hz":
    case "khz":
      return B_FREQUENCY;
    case "dpi":
    case "dpcm":
    case "dppx":
    case "x":
      return B_RESOLUTION;
    case "fr":
      return B_FLEX;
  }
  return -1;
}

/** Factor converting `unit` to its canonical unit, NaN when it is not convertible (em, vw, ...). */
function canonicalFactor(unit: string): number {
  switch (unit) {
    case "in":
      return 96;
    case "cm":
      return 96 / 2.54;
    case "mm":
      return 96 / 25.4;
    case "q":
      return 96 / 101.6;
    case "pt":
      return 96 / 72;
    case "pc":
      return 16;
    case "grad":
      return 0.9;
    case "rad":
      return 180 / Math.PI;
    case "turn":
      return 360;
    case "ms":
      return 0.001;
    case "khz":
      return 1000;
    case "dpi":
      return 1 / 96;
    case "dpcm":
      return 2.54 / 96;
    case "x":
      return 1;
  }
  return NaN;
}

// --- types -----------------------------------------------------------------------------------
// https://drafts.csswg.org/css-typed-om-1/#cssnumericvalue-type
// A type is one int: the exponent of base type i, biased by 8, in bits 4i..4i+3 (-8..7), and the
// percent hint (base type + 1, 0 for null) in bits 28..30. -1 is failure.

const T_NUMBER = 0x08888888;
const EXPS = 0x0fffffff;
const T_FAIL = -1;

function single(base: number): number {
  return T_NUMBER + (1 << (base * 4));
}

function exponent(t: number, base: number): number {
  return ((t >>> (base * 4)) & 15) - 8;
}

function withExponent(t: number, base: number, e: number): number {
  return (t & ~(15 << (base * 4))) | ((e + 8) << (base * 4));
}

/** https://drafts.csswg.org/css-typed-om-1/#apply-the-percent-hint */
function applyHint(t: number, base: number): number {
  const p = exponent(t, B_PERCENT);
  if (p !== 0) {
    const e = exponent(t, base) + p;
    if (e < -8 || e > 7) return T_FAIL;
    t = withExponent(withExponent(t, base, e), B_PERCENT, 0);
  }
  return (t & EXPS) | ((base + 1) << 28);
}

/** Steps 1-2 of adding / multiplying types: reconciles the percent hints; [a, b] in `pair`. */
function reconcileHints(a: number, b: number): boolean {
  const ha = a >>> 28;
  const hb = b >>> 28;
  if (ha !== 0 && hb !== 0 && ha !== hb) return false;
  if (ha !== 0 && hb === 0) b = applyHint(b, ha - 1);
  else if (hb !== 0 && ha === 0) a = applyHint(a, hb - 1);
  pairA = a;
  pairB = b;
  return a !== T_FAIL && b !== T_FAIL;
}
let pairA = 0;
let pairB = 0;

/** https://drafts.csswg.org/css-typed-om-1/#cssnumericvalue-add-two-types */
function addTypes(a: number, b: number): number {
  if (a === T_FAIL || b === T_FAIL || !reconcileHints(a, b)) return T_FAIL;
  a = pairA;
  b = pairB;
  if ((a & EXPS) === (b & EXPS)) return a;
  if (exponent(a, B_PERCENT) !== 0 || exponent(b, B_PERCENT) !== 0) {
    for (let base = 0; base < B_PERCENT; base++) {
      const a2 = applyHint(a, base);
      const b2 = applyHint(b, base);
      if (a2 !== T_FAIL && b2 !== T_FAIL && (a2 & EXPS) === (b2 & EXPS)) return a2;
    }
  }
  return T_FAIL;
}

/** https://drafts.csswg.org/css-typed-om-1/#cssnumericvalue-multiply-two-types */
function multiplyTypes(a: number, b: number): number {
  if (a === T_FAIL || b === T_FAIL || !reconcileHints(a, b)) return T_FAIL;
  a = pairA;
  b = pairB;
  let t = a;
  for (let base = 0; base <= B_PERCENT; base++) {
    const e = exponent(a, base) + exponent(b, base);
    if (e < -8 || e > 7) return T_FAIL;
    t = withExponent(t, base, e);
  }
  return t;
}

/** https://drafts.csswg.org/css-typed-om-1/#cssmathinvert-type */
function invertType(t: number): number {
  if (t === T_FAIL) return T_FAIL;
  let out = t;
  for (let base = 0; base <= B_PERCENT; base++) {
    const e = -exponent(t, base);
    if (e > 7) return T_FAIL;
    out = withExponent(out, base, e);
  }
  return out;
}

/**
 * https://drafts.csswg.org/css-values-4/#calc-type-checking — whether type `t` matches one of the
 * types in `accept` (`<length-percentage>` and the like when M_PERCENT is with them).
 */
function matches(t: number, accept: number): boolean {
  if (t === T_FAIL) return false;
  if (t === T_NUMBER) return (accept & (M_NUMBER | M_INTEGER | M_ANY)) !== 0;
  if (t === single(B_PERCENT)) return (accept & (M_PERCENT | M_ANY)) !== 0;
  const hint = t >>> 28;
  const exps = (t & EXPS) | 0;
  for (let base = 0; base < B_PERCENT; base++) {
    if (exps !== single(base)) continue;
    if (hint !== 0 && hint !== base + 1) return false;
    if ((accept & M_ANY) !== 0) return true;
    if (hint !== 0 && (accept & M_PERCENT) === 0) return false;
    if (base === B_LENGTH) return (accept & M_LENGTH) !== 0;
    if (base === B_ANGLE) return (accept & M_ANGLE) !== 0;
    if (base === B_TIME) return (accept & M_TIME) !== 0;
    return false;
  }
  return false;
}

// --- calculation tree ------------------------------------------------------------------------

const K_NUMBER = 0;
const K_PERCENT = 1;
const K_DIMENSION = 2;
const K_SUM = 3;
const K_PRODUCT = 4;
const K_NEGATE = 5;
const K_INVERT = 6;
/** A math function other than calc() (min(), round(), sin(), ...): `unit` holds its name. */
const K_FUNCTION = 7;
/** clamp()'s `none` bound. */
const K_NONE = 8;

// round() strategies, kept in a K_FUNCTION round node's `value`.
const ROUND_NEAREST = 0;
const ROUND_UP = 1;
const ROUND_DOWN = 2;
const ROUND_TO_ZERO = 3;
const ROUND_NAMES = ["nearest", "up", "down", "to-zero"];

/** https://drafts.csswg.org/css-values-4/#calculation-tree */
class MathNode {
  declare kind: number;
  declare value: number;
  /** Lowercase unit of a dimension, function name of a K_FUNCTION node, "" otherwise. */
  declare unit: string;
  declare children: MathNode[] | null;
  /** Packed type (see "types" above). */
  declare type: number;

  constructor(kind: number, value: number, unit: string, children: MathNode[] | null, type: number) {
    this.kind = kind;
    this.value = value;
    this.unit = unit;
    this.children = children;
    this.type = type;
  }
}

function isNumeric(n: MathNode): boolean {
  return n.kind <= K_DIMENSION;
}

/** Numeric value in a canonical unit (or a number): the product folding of step 8 can use it. */
function isCanonical(n: MathNode): boolean {
  return n.kind === K_NUMBER || (n.kind === K_DIMENSION && CANONICAL.indexOf(n.unit) !== -1);
}

function sameUnit(a: MathNode, b: MathNode): boolean {
  return a.kind === b.kind && a.unit === b.unit;
}

// oxfmt-ignore
const MATH_NAMES = [
  "calc", "min", "max", "clamp", "round", "mod", "rem", "abs", "sign", "sin", "cos", "tan",
  "asin", "acos", "atan", "atan2", "pow", "sqrt", "hypot", "log", "exp",
];
const MATH_NAME_SET = new Set(MATH_NAMES);

/** A math function this module parses (lowercase name). */
export function isMathFunction(lower: string): boolean {
  return MATH_NAME_SET.has(lower);
}

/** `s` has a math function call (`calc(`, `min(`, ... in any case) anywhere; allocation-free. */
export function hasMathFunction(s: string): boolean {
  let i = s.indexOf("(");
  while (i !== -1) {
    let start = i;
    while (start > 0 && isNameCode(s.charCodeAt(start - 1))) start--;
    const len = i - start;
    if (len >= 3 && len <= 5) {
      for (let k = 0; k < MATH_NAMES.length; k++) {
        const name = MATH_NAMES[k];
        if (name.length === len && sameName(s, start, name)) return true;
      }
    }
    i = s.indexOf("(", i + 1);
  }
  return false;
}

function isNameCode(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c >= 0x80;
}

function sameName(s: string, start: number, lower: string): boolean {
  for (let k = 0; k < lower.length; k++) {
    const c = s.charCodeAt(start + k);
    if ((c >= 65 && c <= 90 ? c | 32 : c) !== lower.charCodeAt(k)) return false;
  }
  return true;
}

// --- parsing ---------------------------------------------------------------------------------

/**
 * https://drafts.csswg.org/css-values-4/#parse-a-calculation over a tokenizer positioned just
 * after a math function's function token. Typing happens as nodes are built; any invalid input
 * makes the parse functions return null. A function we do not parse inside the expression
 * (anchor(), a vendor calc, ...) sets `unsupported` so the caller keeps the value as written.
 */
class MathParser {
  declare t: CSSTokenizer;
  /** Current token type, and whether whitespace came before it. */
  declare tok: number;
  declare ws: boolean;
  declare unsupported: boolean;
  /** Source offset just past the last `)` closed (the end of the outermost function once parsed). */
  declare closeEnd: number;

  constructor(t: CSSTokenizer) {
    this.t = t;
    this.tok = TK_EOF;
    this.ws = false;
    this.unsupported = false;
    this.closeEnd = 0;
  }

  advance(): void {
    let ws = false;
    let tok = this.t.next();
    while (tok === TK_WHITESPACE) {
      ws = true;
      tok = this.t.next();
    }
    this.tok = tok;
    this.ws = ws;
  }

  /** At `)` (or the end of input, which closes every block); consumes it. */
  close(): boolean {
    this.closeEnd = this.t.end;
    if (this.tok === TK_RPAREN) {
      this.advance();
      return true;
    }
    return this.tok === TK_EOF;
  }

  /** At `,`; consumes it. */
  comma(): boolean {
    if (this.tok !== TK_COMMA) return false;
    this.advance();
    return true;
  }

  /** `<calc-sum> = <calc-product> [ [ '+' | '-' ] <calc-product> ]*` (operators need whitespace on both sides). */
  sum(): MathNode | null {
    const first = this.product();
    if (first === null) return null;
    let children: MathNode[] | null = null;
    let type = first.type;
    while (this.tok === TK_DELIM && (this.t.value === "+" || this.t.value === "-")) {
      const minus = this.t.value === "-";
      if (!this.ws) return null;
      this.advance();
      if (!this.ws) return null;
      let rhs = this.product();
      if (rhs === null) return null;
      type = addTypes(type, rhs.type);
      if (type === T_FAIL) return null;
      if (minus) rhs = new MathNode(K_NEGATE, 0, "", [rhs], rhs.type);
      if (children === null) children = [first];
      children.push(rhs);
    }
    return children === null ? first : new MathNode(K_SUM, 0, "", children, type);
  }

  /** `<calc-product> = <calc-value> [ [ '*' | '/' ] <calc-value> ]*` */
  product(): MathNode | null {
    const first = this.value();
    if (first === null) return null;
    let children: MathNode[] | null = null;
    let type = first.type;
    while (this.tok === TK_DELIM && (this.t.value === "*" || this.t.value === "/")) {
      const divide = this.t.value === "/";
      this.advance();
      let rhs = this.value();
      if (rhs === null) return null;
      if (divide) rhs = new MathNode(K_INVERT, 0, "", [rhs], invertType(rhs.type));
      type = multiplyTypes(type, rhs.type);
      if (type === T_FAIL) return null;
      if (children === null) children = [first];
      children.push(rhs);
    }
    return children === null ? first : new MathNode(K_PRODUCT, 0, "", children, type);
  }

  /** `<calc-value> = <number> | <dimension> | <percentage> | <calc-keyword> | ( <calc-sum> )`, or a nested math function. */
  value(): MathNode | null {
    const t = this.t;
    let node: MathNode;
    switch (this.tok) {
      case TK_NUMBER:
        node = new MathNode(K_NUMBER, t.num, "", null, T_NUMBER);
        break;
      case TK_PERCENTAGE:
        node = new MathNode(K_PERCENT, t.num, "%", null, single(B_PERCENT));
        break;
      case TK_DIMENSION: {
        const unit = asciiLowercase(t.unit);
        const base = unitBase(unit);
        if (base === -1) return null;
        node = new MathNode(K_DIMENSION, t.num, unit, null, single(base));
        break;
      }
      case TK_IDENT: {
        // https://drafts.csswg.org/css-values-4/#calc-constants (ASCII case-insensitive)
        const v = constant(asciiLowercase(t.value));
        if (v === undefined) return null;
        node = new MathNode(K_NUMBER, v, "", null, T_NUMBER);
        break;
      }
      case TK_LPAREN: {
        this.advance();
        const inner = this.sum();
        if (inner === null || !this.close()) return null;
        return inner;
      }
      case TK_FUNCTION: {
        const name = asciiLowercase(t.value);
        if (!MATH_NAME_SET.has(name)) {
          this.unsupported = true;
          return null;
        }
        return this.fn(name);
      }
      default:
        return null;
    }
    this.advance();
    return node;
  }

  /** A math function's arguments up to its `)`; the current token is its function token. */
  fn(name: string): MathNode | null {
    this.advance();
    if (name === "calc") {
      const inner = this.sum();
      return inner !== null && this.close() ? inner : null;
    }
    const args: MathNode[] = [];
    let strategy = -1;
    while (true) {
      let arg: MathNode | null;
      if (this.tok === TK_IDENT && name === "round" && args.length === 0 && strategy === -1) {
        const s = ROUND_NAMES.indexOf(asciiLowercase(this.t.value));
        if (s !== -1) {
          // https://drafts.csswg.org/css-values-4/#typedef-rounding-strategy
          strategy = s;
          this.advance();
          if (!this.comma()) return null;
          continue;
        }
      }
      if (this.tok === TK_IDENT && name === "clamp" && args.length !== 1 && asciiLowercase(this.t.value) === "none") {
        arg = new MathNode(K_NONE, 0, "", null, T_NUMBER);
        this.advance();
      } else arg = this.sum();
      if (arg === null) return null;
      args.push(arg);
      if (this.comma()) continue;
      if (!this.close()) return null;
      break;
    }
    const type = functionType(name, args);
    if (type === T_FAIL) return null;
    if (name === "round" && args.length === 1) args.push(new MathNode(K_NUMBER, 1, "", null, T_NUMBER));
    return new MathNode(K_FUNCTION, strategy === -1 ? ROUND_NEAREST : strategy, name, args, type);
  }
}

function constant(lower: string): number | undefined {
  switch (lower) {
    case "e":
      return Math.E;
    case "pi":
      return Math.PI;
    case "infinity":
      return Infinity;
    case "-infinity":
      return -Infinity;
    case "nan":
      return NaN;
  }
  return undefined;
}

/** Argument counts and the result type of each math function (https://drafts.csswg.org/css-values-4/#math). */
function functionType(name: string, args: MathNode[]): number {
  const n = args.length;
  switch (name) {
    // https://drafts.csswg.org/css-values-4/#comp-func
    case "min":
    case "max":
    case "hypot":
      return sumOfTypes(args, 0);
    case "clamp":
      if (n !== 3 || args[1].kind === K_NONE) return T_FAIL;
      return sumOfTypes(args, 0);
    // https://drafts.csswg.org/css-values-4/#round-func: B may be left out only for a <number>.
    case "round":
      if (n === 1) return args[0].type === T_NUMBER ? T_NUMBER : T_FAIL;
      return n === 2 ? addTypes(args[0].type, args[1].type) : T_FAIL;
    case "mod":
    case "rem":
      return n === 2 ? addTypes(args[0].type, args[1].type) : T_FAIL;
    // https://drafts.csswg.org/css-values-4/#trig-funcs
    case "sin":
    case "cos":
    case "tan": {
      if (n !== 1) return T_FAIL;
      const t = args[0].type;
      return t === T_NUMBER || t === single(B_ANGLE) ? T_NUMBER : T_FAIL;
    }
    case "asin":
    case "acos":
    case "atan":
      return n === 1 && args[0].type === T_NUMBER ? single(B_ANGLE) : T_FAIL;
    case "atan2":
      return n === 2 && addTypes(args[0].type, args[1].type) !== T_FAIL ? single(B_ANGLE) : T_FAIL;
    // https://drafts.csswg.org/css-values-4/#exponent-funcs
    case "pow":
      return n === 2 && args[0].type === T_NUMBER && args[1].type === T_NUMBER ? T_NUMBER : T_FAIL;
    case "sqrt":
    case "exp":
      return n === 1 && args[0].type === T_NUMBER ? T_NUMBER : T_FAIL;
    case "log":
      return (n === 1 || n === 2) && sumOfTypes(args, 0) === T_NUMBER ? T_NUMBER : T_FAIL;
    // https://drafts.csswg.org/css-values-4/#sign-funcs
    case "abs":
      return n === 1 ? args[0].type : T_FAIL;
    case "sign":
      return n === 1 && args[0].type !== T_FAIL ? T_NUMBER : T_FAIL;
  }
  return T_FAIL;
}

/** The added types of `args` (skipping clamp()'s `none`). */
function sumOfTypes(args: MathNode[], start: number): number {
  let type = -2;
  for (let i = start; i < args.length; i++) {
    if (args[i].kind === K_NONE) continue;
    type = type === -2 ? args[i].type : addTypes(type, args[i].type);
    if (type === T_FAIL) return T_FAIL;
  }
  return type === -2 ? T_FAIL : type;
}

// --- simplification --------------------------------------------------------------------------

/** https://drafts.csswg.org/css-values-4/#simplify-a-calculation-tree */
function simplify(root: MathNode): MathNode {
  // Step 1: a numeric value converts to its canonical unit when it can (`1in` → `96px`).
  if (root.kind === K_DIMENSION) {
    const f = canonicalFactor(root.unit);
    if (f === f) {
      root.value *= f;
      root.unit = CANONICAL[unitBase(root.unit)];
    }
    return root;
  }
  const children = root.children;
  if (children === null) return root;
  // Step 3: simplify the children.
  for (let i = 0; i < children.length; i++) children[i] = simplify(children[i]);
  switch (root.kind) {
    case K_NEGATE: {
      // Step 5.
      const child = children[0];
      if (isNumeric(child)) {
        child.value = -child.value;
        return child;
      }
      return child.kind === K_NEGATE ? child.children![0] : root;
    }
    case K_INVERT: {
      // Step 6.
      const child = children[0];
      if (child.kind === K_NUMBER) {
        child.value = 1 / child.value;
        return child;
      }
      return child.kind === K_INVERT ? child.children![0] : root;
    }
    case K_SUM:
      return simplifySum(root, children);
    case K_PRODUCT:
      return simplifyProduct(root, children);
  }
  return simplifyFunction(root, children);
}

/** Step 7: flatten nested sums, combine numeric children with identical units. */
function simplifySum(root: MathNode, children: MathNode[]): MathNode {
  const out: MathNode[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.kind === K_SUM) {
      const grand = child.children!;
      for (let k = 0; k < grand.length; k++) addTerm(out, grand[k]);
    } else addTerm(out, child);
  }
  if (out.length === 1) return out[0];
  root.children = out;
  return root;
}

function addTerm(out: MathNode[], term: MathNode): void {
  if (isNumeric(term)) {
    for (let i = 0; i < out.length; i++) {
      if (sameUnit(out[i], term)) {
        out[i].value += term.value;
        return;
      }
    }
  }
  out.push(term);
}

/**
 * Step 8: flatten nested products and multiply the numbers together; one number and one sum of
 * numeric values distribute (`2 * (10px + 5%)` → `10% + 20px`), and children that are all in
 * canonical units fold into one value when their type is one a math function can have.
 */
function simplifyProduct(root: MathNode, children: MathNode[]): MathNode {
  let factor = 1;
  let numbers = 0;
  const rest: MathNode[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const list = child.kind === K_PRODUCT ? child.children! : null;
    const n = list === null ? 1 : list.length;
    for (let k = 0; k < n; k++) {
      const c = list === null ? child : list[k];
      if (c.kind === K_NUMBER) {
        factor *= c.value;
        numbers++;
      } else rest.push(c);
    }
  }
  if (rest.length === 0) return new MathNode(K_NUMBER, factor, "", null, T_NUMBER);
  if (rest.length === 1) {
    const only = rest[0];
    if (isNumeric(only)) {
      only.value *= factor;
      return only;
    }
    if (only.kind === K_SUM && allNumeric(only.children!)) {
      const terms = only.children!;
      for (let i = 0; i < terms.length; i++) terms[i].value *= factor;
      return only;
    }
  } else {
    let value = factor;
    let foldable = true;
    for (let i = 0; i < rest.length && foldable; i++) {
      const c = rest[i];
      if (isCanonical(c)) value *= c.value;
      else if (c.kind === K_INVERT && isCanonical(c.children![0])) value /= c.children![0].value;
      else foldable = false;
    }
    if (foldable) {
      const type = root.type & EXPS;
      if (type === T_NUMBER) return new MathNode(K_NUMBER, value, "", null, T_NUMBER);
      for (let base = 0; base < B_PERCENT; base++)
        if (type === single(base)) return new MathNode(K_DIMENSION, value, CANONICAL[base], null, single(base));
    }
  }
  if (numbers !== 0) rest.unshift(new MathNode(K_NUMBER, factor, "", null, T_NUMBER));
  root.children = rest;
  return root;
}

function allNumeric(nodes: MathNode[]): boolean {
  for (let i = 0; i < nodes.length; i++) if (!isNumeric(nodes[i])) return false;
  return true;
}

/** Step 4: a math function whose arguments are numeric values of one unit is evaluated; min()/max() combine children of the same unit. */
function simplifyFunction(root: MathNode, args: MathNode[]): MathNode {
  const name = root.unit;
  if (name === "min" || name === "max") {
    const min = name === "min";
    const out: MathNode[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      let merged = false;
      if (isNumeric(a)) {
        for (let k = 0; k < out.length && !merged; k++) {
          const b = out[k];
          if (!sameUnit(b, a)) continue;
          if (min ? a.value < b.value : a.value > b.value) b.value = a.value;
          merged = true;
        }
      }
      if (!merged) out.push(a);
    }
    if (out.length === 1) return out[0];
    root.children = out;
    return root;
  }
  // Every argument numeric (or clamp()'s none) with the same unit.
  let unitOf: MathNode | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.kind === K_NONE) continue;
    if (!isNumeric(a)) return root;
    if (unitOf === null) unitOf = a;
    else if (!sameUnit(unitOf, a)) return root;
  }
  const a = args[0];
  const v = a.value;
  const b = args.length > 1 ? args[1].value : 0;
  switch (name) {
    case "clamp": {
      // https://drafts.csswg.org/css-values-4/#funcdef-clamp: max(MIN, min(VAL, MAX)).
      const lo = a.kind === K_NONE ? -Infinity : v;
      const hi = args[2].kind === K_NONE ? Infinity : args[2].value;
      return numeric(args[1], Math.max(lo, Math.min(args[1].value, hi)));
    }
    case "hypot": {
      let sum = 0;
      for (let i = 0; i < args.length; i++) sum += args[i].value * args[i].value;
      return numeric(a, Math.sqrt(sum));
    }
    case "abs":
      return numeric(a, Math.abs(v));
    case "sign":
      // 1em or 5% may be 0 or negative once resolved; only a canonical unit's sign is known.
      return isCanonical(a) ? number(Math.sign(v)) : root;
    case "round":
      return numeric(a, roundTo(root.value, v, b));
    case "mod":
      // https://drafts.csswg.org/css-values-4/#funcdef-mod: the sign of B.
      return numeric(
        a,
        b === 0 || !Number.isFinite(v) ? NaN : Number.isFinite(b) ? v - b * Math.floor(v / b) : v * b < 0 ? NaN : v,
      );
    case "rem":
      return numeric(a, b === 0 || !Number.isFinite(v) ? NaN : Number.isFinite(b) ? v - b * Math.trunc(v / b) : v);
    case "sin":
    case "cos":
    case "tan": {
      const rad = a.kind === K_NUMBER ? v : a.unit === "deg" ? (v * Math.PI) / 180 : NaN;
      if (rad !== rad) return root;
      return number(name === "sin" ? Math.sin(rad) : name === "cos" ? Math.cos(rad) : Math.tan(rad));
    }
    case "asin":
      return degrees(Math.asin(v));
    case "acos":
      return degrees(Math.acos(v));
    case "atan":
      return degrees(Math.atan(v));
    case "atan2":
      return degrees(Math.atan2(v, b));
    case "pow":
      return number(v ** b);
    case "sqrt":
      return number(Math.sqrt(v));
    case "exp":
      return number(Math.exp(v));
    case "log":
      return number(args.length === 1 ? Math.log(v) : Math.log(v) / Math.log(b));
  }
  return root;
}

function numeric(like: MathNode, value: number): MathNode {
  like.value = value;
  return like;
}

function number(value: number): MathNode {
  return new MathNode(K_NUMBER, value, "", null, T_NUMBER);
}

function degrees(radians: number): MathNode {
  return new MathNode(K_DIMENSION, (radians * 180) / Math.PI, "deg", null, single(B_ANGLE));
}

/** https://drafts.csswg.org/css-values-4/#funcdef-round */
function roundTo(strategy: number, a: number, b: number): number {
  b = Math.abs(b);
  if (b === 0 || (!Number.isFinite(a) && !Number.isFinite(b))) return NaN;
  if (!Number.isFinite(a)) return a;
  if (!Number.isFinite(b)) {
    if (strategy === ROUND_UP) return a > 0 ? Infinity : a < 0 || Object.is(a, -0) ? -0 : 0;
    if (strategy === ROUND_DOWN) return a < 0 ? -Infinity : Object.is(a, -0) || a > 0 ? (a > 0 ? 0 : -0) : 0;
    return a < 0 || Object.is(a, -0) ? -0 : 0;
  }
  const down = Math.floor(a / b) * b;
  const up = Math.ceil(a / b) * b;
  switch (strategy) {
    case ROUND_UP:
      return up;
    case ROUND_DOWN:
      return down;
    case ROUND_TO_ZERO:
      return Math.abs(down) < Math.abs(up) ? down : up;
  }
  // nearest: halfway values round up.
  return a - down < up - a ? down : up;
}

// --- serialization ---------------------------------------------------------------------------

/**
 * A number in a math function: at most 6 significant digits like browsers and jsdom
 * (https://github.com/w3c/csswg-drafts/issues/7416); -0 serializes as 0.
 */
function formatCalcNumber(n: number): string {
  return "" + Number(n.toPrecision(6));
}

/**
 * A numeric value. Infinite and NaN values serialize as `infinity * 1<canonical unit>`
 * (https://drafts.csswg.org/css-values-4/#calc-ieee).
 */
function serializeNumeric(kind: number, value: number, unit: string): string {
  if (value === value && value !== Infinity && value !== -Infinity) {
    const s = formatCalcNumber(value);
    return kind === K_NUMBER ? s : s + unit;
  }
  const word = value !== value ? "NaN" : value > 0 ? "infinity" : "-infinity";
  if (kind === K_NUMBER) return word;
  return word + " * 1" + (kind === K_PERCENT ? "%" : CANONICAL[unitBase(unit)]);
}

/** Sort order of https://drafts.csswg.org/css-values-4/#sort-a-calculations-children. */
function sortRank(n: MathNode): number {
  return n.kind <= K_DIMENSION ? n.kind : 3;
}

/** Stable insertion sort: numbers, percentages, dimensions by unit, then the rest in order. */
function sortChildren(nodes: MathNode[]): void {
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const rank = sortRank(n);
    let j = i - 1;
    while (j >= 0) {
      const m = nodes[j];
      const r = sortRank(m);
      if (r < rank || (r === rank && (rank !== K_DIMENSION || m.unit <= n.unit))) break;
      nodes[j + 1] = m;
      j--;
    }
    nodes[j + 1] = n;
  }
}

/** https://drafts.csswg.org/css-values-4/#serialize-a-calculation-tree — `nested` when the parent is a Sum/Product/Negate/Invert (adds parentheses). */
function serializeTree(n: MathNode, nested: boolean): string {
  const children = n.children;
  switch (n.kind) {
    case K_NUMBER:
    case K_PERCENT:
    case K_DIMENSION:
      return serializeNumeric(n.kind, n.value, n.unit);
    case K_NONE:
      return "none";
    case K_SUM: {
      const c = children!;
      sortChildren(c);
      let s = serializeTree(c[0], true);
      for (let i = 1; i < c.length; i++) {
        const child = c[i];
        if (child.kind === K_NEGATE) s += " - " + serializeTree(child.children![0], true);
        else if (isNumeric(child) && child.value < 0)
          s += " - " + serializeNumeric(child.kind, -child.value, child.unit);
        else s += " + " + serializeTree(child, true);
      }
      return nested ? "(" + s + ")" : s;
    }
    case K_PRODUCT: {
      const c = children!;
      sortChildren(c);
      let s = serializeTree(c[0], true);
      for (let i = 1; i < c.length; i++) {
        const child = c[i];
        if (child.kind === K_INVERT) s += " / " + serializeTree(child.children![0], true);
        else s += " * " + serializeTree(child, true);
      }
      return nested ? "(" + s + ")" : s;
    }
    case K_NEGATE: {
      const s = "-1 * " + serializeTree(children![0], true);
      return nested ? "(" + s + ")" : s;
    }
    case K_INVERT: {
      const s = "1 / " + serializeTree(children![0], true);
      return nested ? "(" + s + ")" : s;
    }
  }
  // A math function: its arguments as calculation trees, comma-separated.
  const args = children!;
  let s = n.unit + "(";
  if (n.unit === "round" && n.value !== ROUND_NEAREST) s += ROUND_NAMES[n.value] + ", ";
  for (let i = 0; i < args.length; i++) s += (i === 0 ? "" : ", ") + serializeTree(args[i], false);
  return s + ")";
}

/** https://drafts.csswg.org/css-values-4/#serialize-a-math-function: a numeric or operator root is wrapped in calc(). */
function serializeRoot(root: MathNode): string {
  return root.kind === K_FUNCTION ? serializeTree(root, false) : "calc(" + serializeTree(root, false) + ")";
}

// --- entry points ----------------------------------------------------------------------------

/** Set by parseAt: the math function holds a function we do not parse (kept as written). */
let lastUnsupported = false;

/**
 * Parses and simplifies the math function whose function token `t` has just consumed (`name`
 * lowercase), up to its `)`. Null when invalid or of a type outside `accept`, or unsupported.
 */
function parseAt(t: CSSTokenizer, name: string, accept: number): MathNode | null {
  const p = new MathParser(t);
  const root = p.fn(name);
  lastUnsupported = p.unsupported;
  if (root === null || !matches(root.type, accept)) return null;
  // The parser looked one token past the `)`; give it back.
  t.reset(p.closeEnd);
  return simplify(root);
}

/**
 * Specified-value serialization of one math function component (`text` starts with its name,
 * `name` lowercase), whose type must match `accept` (M_* bits). Null when it is invalid there;
 * the text as written when it uses a function this module does not parse.
 */
export function serializeMath(text: string, name: string, accept: number): string | null {
  const t = new CSSTokenizer(text);
  t.next();
  const root = parseAt(t, name, accept);
  if (root === null) return lastUnsupported ? text : null;
  return t.next() === TK_EOF ? serializeRoot(root) : null;
}

// Expected argument types of the transform and filter functions
// (https://drafts.csswg.org/css-transforms-2/#transform-functions,
// https://drafts.fxtf.org/filter-effects-1/#filter-functions).
const LP = M_LENGTH | M_PERCENT;
const NP = M_NUMBER | M_PERCENT;
const ARG_TYPES: Record<string, number> = {
  translate: LP,
  translatex: LP,
  translatey: LP,
  translatez: M_LENGTH,
  translate3d: LP,
  scale: NP,
  scalex: NP,
  scaley: NP,
  scalez: NP,
  scale3d: NP,
  rotate: M_ANGLE,
  rotatex: M_ANGLE,
  rotatey: M_ANGLE,
  rotatez: M_ANGLE,
  rotate3d: M_NUMBER,
  skew: M_ANGLE,
  skewx: M_ANGLE,
  skewy: M_ANGLE,
  matrix: M_NUMBER,
  matrix3d: M_NUMBER,
  perspective: M_LENGTH,
  blur: M_LENGTH,
  "hue-rotate": M_ANGLE,
  brightness: NP,
  contrast: NP,
  grayscale: NP,
  invert: NP,
  opacity: NP,
  saturate: NP,
  sepia: NP,
};

/** The type a math function must have as argument `index` of function `fn` ("" outside one). */
function argType(fn: string, index: number): number {
  const t = ARG_TYPES[fn];
  if (t === undefined) return M_ANY;
  if (fn === "rotate3d" && index === 3) return M_ANGLE;
  if (fn === "translate3d" && index === 2) return M_LENGTH;
  return t;
}

/**
 * A value (or function component) with every math function in it simplified, typed against the
 * transform / filter function it is an argument of, or as any math function type elsewhere
 * (`translateX(calc(10px + 5%))` → `translateX(calc(5% + 10px))`). Null when one is invalid.
 * Callers gate on hasMathFunction.
 */
export function simplifyMathIn(text: string): string | null {
  const t = new CSSTokenizer(text);
  // Enclosing blocks: function name ("" for a plain block) and argument index.
  const names: string[] = [];
  const indexes: number[] = [];
  let out = "";
  let last = 0;
  while (true) {
    const tok = t.next();
    if (tok === TK_EOF) break;
    if (tok === TK_FUNCTION) {
      const name = asciiLowercase(t.value);
      if (MATH_NAME_SET.has(name)) {
        const start = t.start;
        const depth = names.length;
        const root = parseAt(t, name, depth === 0 ? M_ANY : argType(names[depth - 1], indexes[depth - 1]));
        if (root === null) {
          if (!lastUnsupported) return null;
          t.reset(start);
          t.next();
          skipBlock(t);
          continue;
        }
        out += text.slice(last, start) + serializeRoot(root);
        last = t.pos;
        continue;
      }
      names.push(name);
      indexes.push(0);
    } else if (tok === TK_LPAREN || tok === TK_LBRACKET) {
      names.push("");
      indexes.push(0);
    } else if (tok === TK_RPAREN || tok === TK_RBRACKET) {
      names.pop();
      indexes.pop();
    } else if (tok === TK_COMMA && indexes.length !== 0) indexes[indexes.length - 1]++;
  }
  return last === 0 ? text : out + text.slice(last);
}

/** Consumes tokens up to the `)` closing the block just opened. */
export function skipBlock(t: CSSTokenizer): void {
  let depth = 1;
  while (depth > 0) {
    const tok = t.next();
    if (tok === TK_EOF) return;
    if (tok === TK_FUNCTION || tok === TK_LPAREN) depth++;
    else if (tok === TK_RPAREN) depth--;
  }
}

/**
 * The arguments of an sRGB color function (rgb(), hsl(), hwb()) with each math function replaced
 * by the plain number, percentage or angle it resolves to (`calc(255 / 2)` → `127.5`), which is
 * how their specified value serializes (https://drafts.csswg.org/css-color-4/#resolving-sRGB-values).
 * Null when one is invalid or does not resolve to a single value.
 */
export function resolveMathArgs(inner: string): string | null {
  const t = new CSSTokenizer(inner);
  let out = "";
  let last = 0;
  while (true) {
    const tok = t.next();
    if (tok === TK_EOF) break;
    if (tok !== TK_FUNCTION) continue;
    const name = asciiLowercase(t.value);
    if (!MATH_NAME_SET.has(name)) return null;
    const start = t.start;
    const root = parseAt(t, name, M_NUMBER | M_PERCENT | M_ANGLE);
    if (root === null || !isNumeric(root) || !Number.isFinite(root.value)) return null;
    out += inner.slice(last, start) + root.value + root.unit;
    last = t.pos;
  }
  return last === 0 ? inner : out + inner.slice(last);
}
