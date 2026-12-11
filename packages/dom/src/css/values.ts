// Declaration value parsing, validation and specified-value serialization.
// https://drafts.csswg.org/cssom/#parse-a-css-value
// https://drafts.csswg.org/cssom/#serialize-a-css-value
// https://drafts.csswg.org/css-values-4/
//
// Behavior is modeled on jsdom's (differentially tested): properties with a known grammar
// (lengths, colors, keywords, numbers — the ones React and tests set) are validated and
// normalized (`10PX` → `10px`, `0` → `0px`, `#f00` → `rgb(255, 0, 0)`, `FLEX` → `flex`);
// properties with complex grammars keep the trimmed source text after a token-level sanity
// check (balanced blocks, no bad strings/urls, no top-level `!` / `;`).

import {
  CSSTokenizer,
  TK_BAD_STRING,
  TK_BAD_URL,
  TK_COMMA,
  TK_DELIM,
  TK_DIMENSION,
  TK_EOF,
  TK_FUNCTION,
  TK_HASH,
  TK_IDENT,
  TK_LBRACE,
  TK_LBRACKET,
  TK_LPAREN,
  TK_NUMBER,
  TK_PERCENTAGE,
  TK_RBRACE,
  TK_RBRACKET,
  TK_RPAREN,
  TK_SEMICOLON,
  TK_STRING,
  TK_URL,
  TK_WHITESPACE,
  isIdentChar,
  isIdentStart,
} from "./tokenizer.ts";
import { asciiLowercase } from "../nodes/attributes.ts";
import { normalizeColor } from "./colors.ts";
import { serializeString } from "../selectors/serialize.ts";
import {
  ANGLE_UNITS,
  LENGTH_UNITS,
  M_ANGLE,
  M_ANY,
  M_INTEGER,
  M_LENGTH,
  M_NUMBER,
  M_PERCENT,
  M_TIME,
  TIME_UNITS,
  hasMathFunction,
  isMathFunction,
  serializeMath,
  simplifyMathIn,
} from "./math.ts";

// --- components ---------------------------------------------------------------------------

/** One top-level component value of a declaration value. */
export class Comp {
  declare type: number;
  /** Source text of the whole component (a function includes its arguments). */
  declare text: string;
  /** Lowercased ident / function name / unit; "" otherwise. */
  declare lower: string;
  declare num: number;
  declare isInteger: boolean;
  /** Decoded string/url value. */
  declare value: string;

  constructor(type: number, text: string, lower: string, num: number, isInteger: boolean, value: string) {
    this.type = type;
    this.text = text;
    this.lower = lower;
    this.num = num;
    this.isInteger = isInteger;
    this.value = value;
  }
}

/** Separator pseudo-type for whitespace between components (kept so callers can rebuild text). */
export const COMP_SPACE = 100;

/**
 * Splits a value into top-level components. Whitespace runs become a single COMP_SPACE;
 * commas and "/" are kept as their own components. Returns null when the value can never be
 * valid (bad tokens, unbalanced closers, top-level `;`, `!` or `{}` blocks).
 */
export function splitComponents(value: string): Comp[] | null {
  const t = new CSSTokenizer(value);
  const out: Comp[] = [];
  const stack: number[] = [];
  while (true) {
    const type = t.next();
    if (type === TK_EOF) break;
    switch (type) {
      case TK_WHITESPACE:
        if (out.length !== 0 && out[out.length - 1].type !== COMP_SPACE)
          out.push(new Comp(COMP_SPACE, " ", "", 0, true, ""));
        continue;
      case TK_BAD_STRING:
      case TK_BAD_URL:
      case TK_SEMICOLON:
      case TK_RPAREN:
      case TK_RBRACKET:
      case TK_RBRACE:
      case TK_LBRACE:
        return null;
      case TK_DELIM:
        if (t.value === "!") return null;
        out.push(new Comp(TK_DELIM, t.value, t.value, 0, true, t.value));
        continue;
      case TK_FUNCTION:
      case TK_LPAREN:
      case TK_LBRACKET: {
        const start = t.start;
        const lower = type === TK_FUNCTION ? asciiLowercase(t.value) : "";
        stack.length = 0;
        stack.push(type === TK_LBRACKET ? TK_RBRACKET : TK_RPAREN);
        while (stack.length > 0) {
          const inner = t.next();
          if (inner === TK_EOF) break;
          if (inner === TK_BAD_STRING || inner === TK_BAD_URL) return null;
          if (inner === stack[stack.length - 1]) stack.pop();
          else if (inner === TK_FUNCTION || inner === TK_LPAREN) stack.push(TK_RPAREN);
          else if (inner === TK_LBRACKET) stack.push(TK_RBRACKET);
          else if (inner === TK_LBRACE) stack.push(TK_RBRACE);
          else if (inner === TK_RPAREN || inner === TK_RBRACKET || inner === TK_RBRACE) return null;
        }
        // Auto-close an unterminated block (https://drafts.csswg.org/css-syntax-3/#consume-simple-block).
        let text = value.slice(start, t.end);
        for (let i = stack.length - 1; i >= 0; i--)
          text += stack[i] === TK_RPAREN ? ")" : stack[i] === TK_RBRACKET ? "]" : "}";
        out.push(new Comp(type, text, lower, 0, true, ""));
        continue;
      }
      default:
        out.push(
          new Comp(
            type,
            value.slice(t.start, t.end),
            type === TK_IDENT ? asciiLowercase(t.value) : type === TK_DIMENSION ? asciiLowercase(t.unit) : "",
            t.num,
            t.isInteger,
            t.value,
          ),
        );
    }
  }
  if (out.length !== 0 && out[out.length - 1].type === COMP_SPACE) out.pop();
  return out;
}

/** Splits components on COMP_SPACE (top-level whitespace) into groups; commas/slashes stay as their own groups' members. */
export function significant(comps: Comp[]): Comp[] {
  const out: Comp[] = [];
  for (let i = 0; i < comps.length; i++) if (comps[i].type !== COMP_SPACE) out.push(comps[i]);
  return out;
}

// --- numbers ------------------------------------------------------------------------------

/** https://drafts.csswg.org/cssom/#serialize-a-css-component-value (<number>) */
export function formatNumber(n: number): string {
  if (Object.is(n, -0)) return "0";
  const s = String(n);
  if (s.indexOf("e") === -1) return s;
  // Avoid exponent notation like browsers.
  if (Math.abs(n) < 1e-6) return "0";
  return n.toFixed(0);
}

/** `num` `unit` in px for an absolute length unit (https://drafts.csswg.org/css-values-4/#absolute-lengths), else NaN. */
export function absoluteLength(num: number, unit: string): number {
  switch (unit) {
    case "px":
      return num;
    case "in":
      return num * 96;
    case "cm":
      return (num * 96) / 2.54;
    case "mm":
      return (num * 96) / 25.4;
    case "q":
      return (num * 96) / 101.6;
    case "pt":
      return (num * 96) / 72;
    case "pc":
      return num * 16;
  }
  return NaN;
}

// oxfmt-ignore
const MATH_FUNCTIONS = new Set([
  "calc", "min", "max", "clamp", "round", "mod", "rem", "sin", "cos", "tan", "asin", "acos", "atan", "atan2",
  "pow", "sqrt", "hypot", "log", "exp", "abs", "sign", "env", "-webkit-calc", "-moz-calc", "calc-size", "anchor", "anchor-size",
]);

// --- grammars -----------------------------------------------------------------------------

// The numeric bits are math.ts's, so a grammar's types are also its math functions' accepted types.
export const G_LENGTH = M_LENGTH;
export const G_PERCENT = M_PERCENT;
export const G_NUMBER = M_NUMBER;
export const G_INTEGER = M_INTEGER;
export const G_COLOR = 16;
export const G_TIME = M_TIME;
export const G_ANGLE = M_ANGLE;
export const G_STRING = 128;
export const G_URL = 256;
export const G_NONNEG = 1024;
/** Any value that passes the token sanity check; kept verbatim. */
export const G_ANY = 2048;
/** Comma-separated list of values (each up to `max` components). */
export const G_LIST = 4096;

/** Per-property value grammar for single-component (or N-component repeated) values. */
export class Grammar {
  declare types: number;
  declare keywords: Set<string>;
  /** Allowed (lowercase) function names besides math functions. */
  declare fns: Set<string>;
  /** Maximum number of space-separated components (each matching this grammar). */
  declare max: number;
  /** For max > 1: collapse repeated values like jsdom (`auto auto` is still invalid for width since max is 1). */
  constructor(types: number, keywords: Set<string>, fns: Set<string>, max: number) {
    this.types = types;
    this.keywords = keywords;
    this.fns = fns;
    this.max = max;
  }
}

const ANY = new Grammar(G_ANY, new Set(), new Set(), 1);

/**
 * Compiles a grammar spec: space-separated items. Type codes: L length, P percentage, N
 * number, I integer, C color, T time, A angle, S string, U url, `+` suffix = non-negative;
 * `name()` = allowed function; `*N` = up to N components; `#` = comma-separated list;
 * anything else is a keyword.
 */
export function grammar(spec: string): Grammar {
  let types = 0;
  const keywords = new Set<string>();
  const fns = new Set<string>();
  let max = 1;
  for (const item of spec.split(" ")) {
    if (item === "") continue;
    const code = item.endsWith("+") ? item.slice(0, -1) : item;
    if (item.endsWith("+") && code.length === 1) types |= G_NONNEG;
    switch (code) {
      case "L":
        types |= G_LENGTH;
        continue;
      case "P":
        types |= G_PERCENT;
        continue;
      case "N":
        types |= G_NUMBER;
        continue;
      case "I":
        types |= G_INTEGER;
        continue;
      case "C":
        types |= G_COLOR;
        continue;
      case "T":
        types |= G_TIME;
        continue;
      case "A":
        types |= G_ANGLE;
        continue;
      case "S":
        types |= G_STRING;
        continue;
      case "U":
        types |= G_URL;
        continue;
    }
    if (item === "#") types |= G_LIST;
    else if (item.startsWith("*")) max = Number(item.slice(1));
    else if (item.endsWith("()")) fns.add(item.slice(0, -2));
    else keywords.add(item);
  }
  return new Grammar(types, keywords, fns, max);
}

const SIZE =
  "L+ P+ auto min-content max-content fit-content stretch -webkit-fill-available -moz-available -webkit-min-content -webkit-max-content -webkit-fit-content fit-content()";
const MAX_SIZE =
  "L+ P+ none min-content max-content fit-content stretch -webkit-fill-available -moz-available fit-content()";
const INSET = "L P auto";
const MARGIN = "L P auto";
const PADDING = "L+ P+";
const BORDER_STYLE = "none hidden dotted dashed solid double groove ridge inset outset";
const BORDER_WIDTH = "L+ thin medium thick";
const COLOR = "C";
const RADIUS = "L+ P+ *2";
const OVERFLOW = "visible hidden clip scroll auto overlay -webkit-paged-x -webkit-paged-y";

/** Grammar specs for longhands whose values tests and frameworks commonly set or read. */
const GRAMMAR_SPECS: Record<string, string> = {
  width: SIZE,
  height: SIZE,
  "min-width": SIZE,
  "min-height": SIZE,
  "inline-size": SIZE,
  "block-size": SIZE,
  "min-inline-size": SIZE,
  "min-block-size": SIZE,
  "max-width": MAX_SIZE,
  "max-height": MAX_SIZE,
  "max-inline-size": MAX_SIZE,
  "max-block-size": MAX_SIZE,
  top: INSET,
  right: INSET,
  bottom: INSET,
  left: INSET,
  "inset-block-start": INSET,
  "inset-block-end": INSET,
  "inset-inline-start": INSET,
  "inset-inline-end": INSET,
  "margin-top": MARGIN,
  "margin-right": MARGIN,
  "margin-bottom": MARGIN,
  "margin-left": MARGIN,
  "margin-block-start": MARGIN,
  "margin-block-end": MARGIN,
  "margin-inline-start": MARGIN,
  "margin-inline-end": MARGIN,
  "padding-top": PADDING,
  "padding-right": PADDING,
  "padding-bottom": PADDING,
  "padding-left": PADDING,
  "padding-block-start": PADDING,
  "padding-block-end": PADDING,
  "padding-inline-start": PADDING,
  "padding-inline-end": PADDING,
  "border-top-width": BORDER_WIDTH,
  "border-right-width": BORDER_WIDTH,
  "border-bottom-width": BORDER_WIDTH,
  "border-left-width": BORDER_WIDTH,
  "outline-width": BORDER_WIDTH,
  "column-rule-width": BORDER_WIDTH,
  "border-top-style": BORDER_STYLE,
  "border-right-style": BORDER_STYLE,
  "border-bottom-style": BORDER_STYLE,
  "border-left-style": BORDER_STYLE,
  "outline-style": BORDER_STYLE + " auto",
  "column-rule-style": BORDER_STYLE,
  "border-block-start-color": COLOR,
  "border-block-end-color": COLOR,
  "border-inline-start-color": COLOR,
  "border-inline-end-color": COLOR,
  "border-top-color": COLOR,
  "border-right-color": COLOR,
  "border-bottom-color": COLOR,
  "border-left-color": COLOR,
  color: COLOR,
  "background-color": COLOR,
  "outline-color": COLOR + " auto",
  "caret-color": COLOR + " auto",
  "text-decoration-color": COLOR,
  "column-rule-color": COLOR,
  "accent-color": COLOR + " auto",
  "flood-color": COLOR,
  "lighting-color": COLOR,
  "stop-color": COLOR,
  "text-emphasis-color": COLOR,
  "-webkit-text-fill-color": COLOR,
  "-webkit-text-stroke-color": COLOR,
  "border-top-left-radius": RADIUS,
  "border-top-right-radius": RADIUS,
  "border-bottom-right-radius": RADIUS,
  "border-bottom-left-radius": RADIUS,
  opacity: "N P",
  "fill-opacity": "N P",
  "stroke-opacity": "N P",
  "flood-opacity": "N P",
  "stop-opacity": "N P",
  "z-index": "I auto",
  order: "I",
  "flex-grow": "N+",
  "flex-shrink": "N+",
  "flex-basis": "L+ P+ auto content min-content max-content fit-content",
  "line-height": "N+ L+ P+ normal",
  "font-size": "L+ P+ xx-small x-small small medium large x-large xx-large xxx-large larger smaller math",
  "font-weight": "N+ normal bold bolder lighter",
  "font-style": "normal italic oblique",
  "font-variant": "normal none small-caps all-small-caps petite-caps all-petite-caps unicase titling-caps",
  "font-stretch":
    "P+ normal ultra-condensed extra-condensed condensed semi-condensed semi-expanded expanded extra-expanded ultra-expanded",
  visibility: "visible hidden collapse",
  "pointer-events": "auto none visiblepainted visiblefill visiblestroke visible painted fill stroke all bounding-box",
  position: "static relative absolute fixed sticky -webkit-sticky",
  float: "left right none inline-start inline-end",
  clear: "none left right both inline-start inline-end",
  "box-sizing": "content-box border-box",
  "overflow-x": OVERFLOW,
  "overflow-y": OVERFLOW,
  "overflow-block": OVERFLOW,
  "overflow-inline": OVERFLOW,
  "text-align":
    "start end left right center justify match-parent justify-all -webkit-left -webkit-right -webkit-center -moz-left -moz-right -moz-center",
  "white-space": "normal pre nowrap pre-wrap break-spaces pre-line",
  "user-select": "auto text none contain all",
  "-webkit-user-select": "auto text none contain all",
  "background-image":
    "U none # linear-gradient() radial-gradient() conic-gradient() repeating-linear-gradient() repeating-radial-gradient() repeating-conic-gradient() image-set() -webkit-image-set() url() image() cross-fade() element() paint() -webkit-linear-gradient() -webkit-radial-gradient() -webkit-gradient()",
  "background-attachment": "# scroll fixed local",
  "background-origin": "# border-box padding-box content-box",
  "background-clip": "# border-box padding-box content-box text border-area",
  "background-repeat": "# repeat-x repeat-y repeat space round no-repeat *2",
  "background-size": "# L+ P+ auto cover contain *2",
  "list-style-type": "*1",
  "text-transform": "none capitalize uppercase lowercase full-width full-size-kana math-auto",
  "word-break": "normal keep-all break-all break-word auto-phrase",
  "text-overflow": "clip ellipsis",
  "vertical-align": "L P baseline sub super text-top text-bottom middle top bottom",
  "table-layout": "auto fixed",
  "border-collapse": "collapse separate",
  "empty-cells": "show hide",
  "caption-side": "top bottom",
  "list-style-position": "inside outside",
  resize: "none both horizontal vertical block inline",
  "object-fit": "fill contain cover none scale-down",
  isolation: "auto isolate",
  "mix-blend-mode":
    "normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity plus-darker plus-lighter",
  "backface-visibility": "visible hidden",
  "flex-direction": "row row-reverse column column-reverse",
  "flex-wrap": "nowrap wrap wrap-reverse",
  "animation-duration": "# T+ auto",
  "transition-duration": "# T+",
  "animation-delay": "# T",
  "transition-delay": "# T",
  "animation-iteration-count": "# N+ infinite",
  "animation-direction": "# normal reverse alternate alternate-reverse",
  "animation-fill-mode": "# none forwards backwards both",
  "animation-play-state": "# running paused",
  "tab-size": "N+ L+",
  "row-gap": "L+ P+ normal",
  "column-gap": "L+ P+ normal",
  "outline-offset": "L",
  "letter-spacing": "L P normal",
  "word-spacing": "L P normal",
  "text-indent": "L P",
  "aspect-ratio": "*1",
  inset: "L P auto *4",
  cursor:
    "# U N *3 auto default none context-menu help pointer progress wait cell crosshair text vertical-text alias copy move no-drop not-allowed grab grabbing e-resize n-resize ne-resize nw-resize s-resize se-resize sw-resize w-resize ew-resize ns-resize nesw-resize nwse-resize col-resize row-resize all-scroll zoom-in zoom-out -webkit-grab -webkit-grabbing -webkit-zoom-in -webkit-zoom-out hand",
  "unicode-bidi": "normal embed isolate bidi-override isolate-override plaintext",
  direction: "ltr rtl",
  "writing-mode": "horizontal-tb vertical-rl vertical-lr sideways-rl sideways-lr",
  "content-visibility": "visible auto hidden",
  "scroll-behavior": "auto smooth",
  "touch-action": "*1",
  "will-change": "*1",
  appearance:
    "none auto menulist-button textfield base-select button checkbox listbox menulist meter progress-bar push-button radio searchfield slider-horizontal square-button textarea",
  "-webkit-appearance": "*1",
};

const grammarCache = new Map<string, Grammar>();

/** Grammar for a property name (ANY when we do not validate the property). */
export function grammarFor(name: string): Grammar {
  let g = grammarCache.get(name);
  if (g !== undefined) return g;
  const spec = GRAMMAR_SPECS[name];
  g = spec === undefined || spec === "*1" ? ANY : grammar(spec);
  grammarCache.set(name, g);
  return g;
}

// --- normalization ------------------------------------------------------------------------

export function isCSSWideKeyword(lower: string): boolean {
  const c = lower.charCodeAt(0);
  if (c === 105) return lower === "inherit" || lower === "initial";
  if (c === 117) return lower === "unset";
  if (c === 114) return lower === "revert" || lower === "revert-layer";
  return false;
}

/** Normalizes one component against a grammar; null if it does not match. */
export function normalizeComponent(c: Comp, g: Grammar): string | null {
  const types = g.types;
  const nonneg = (types & G_NONNEG) !== 0;
  switch (c.type) {
    case TK_IDENT:
      if (g.keywords.has(c.lower)) return c.lower;
      if ((types & G_COLOR) !== 0) return normalizeColor(c.text);
      return null;
    case TK_NUMBER:
      if ((types & G_INTEGER) !== 0 && c.isInteger && (!nonneg || c.num >= 0)) return formatNumber(c.num);
      if ((types & G_NUMBER) !== 0 && (!nonneg || c.num >= 0)) return formatNumber(c.num);
      if (c.num === 0 && (types & G_LENGTH) !== 0) return "0px";
      return null;
    case TK_PERCENTAGE:
      if ((types & G_PERCENT) !== 0 && (!nonneg || c.num >= 0)) return formatNumber(c.num) + "%";
      return null;
    case TK_DIMENSION:
      if (nonneg && c.num < 0) return null;
      if ((types & G_LENGTH) !== 0 && LENGTH_UNITS.has(c.lower)) return formatNumber(c.num) + c.lower;
      if ((types & G_TIME) !== 0 && TIME_UNITS.has(c.lower)) return formatNumber(c.num) + c.lower;
      if ((types & G_ANGLE) !== 0 && ANGLE_UNITS.has(c.lower)) return formatNumber(c.num) + c.lower;
      return null;
    case TK_HASH:
      if ((types & G_COLOR) !== 0) return normalizeColor(c.text);
      return null;
    case TK_STRING:
      if ((types & G_STRING) !== 0) return serializeString(c.value);
      return null;
    case TK_URL:
      if ((types & G_URL) !== 0) return serializeUrl(c.value);
      return null;
    case TK_FUNCTION: {
      const name = c.lower;
      if (name === "url" && (types & G_URL) !== 0) {
        const inner = splitComponents(c.text.slice(4, -1));
        if (inner !== null && inner.length === 1 && inner[0].type === TK_STRING) return serializeUrl(inner[0].value);
        return c.text;
      }
      if ((types & (G_LENGTH | G_PERCENT | G_NUMBER | G_INTEGER | G_TIME | G_ANGLE)) !== 0 && MATH_FUNCTIONS.has(name))
        return mathComp(c, types);
      if ((types & G_COLOR) !== 0) {
        const color = normalizeColor(c.text);
        if (color !== null) return color;
      }
      if (g.fns.has(name)) {
        if (GRADIENT_FUNCTIONS.has(name)) return normalizeGradient(c);
        return hasMathFunction(c.text) ? simplifyMathIn(c.text) : c.text;
      }
      return null;
    }
  }
  return null;
}

/**
 * A math function component whose type must match `accept`: simplified and serialized
 * (math.ts), null when invalid; one we do not parse (-webkit-calc(), anchor(), ...) as written.
 */
function mathComp(c: Comp, accept: number): string | null {
  return isMathFunction(c.lower) ? serializeMath(c.text, c.lower, accept) : c.text;
}

// --- gradients ----------------------------------------------------------------------------

const GRADIENT_FUNCTIONS = new Set([
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient",
]);

/**
 * Specified-value serialization of a <gradient> (https://drafts.csswg.org/css-images-4/#gradients,
 * https://drafts.csswg.org/cssom/#serialize-a-css-component-value): function name, keywords and
 * units lower-cased, color stops serialized as colors, arguments joined with ", ", and the
 * default line / shape / position omitted (`to bottom`, `ellipse`, `farthest-corner`,
 * `at center`) like jsdom, numbers and units canonical (`.5em` → `0.5em`, a stop's `0` →
 * `0px`). Returns null when the gradient has an empty argument or no color stop; other
 * unrecognized arguments are kept as written.
 */
export function normalizeGradient(c: Comp): string | null {
  const open = c.text.indexOf("(");
  const comps = splitComponents(c.text.slice(open + 1, -1));
  if (comps === null) return null;
  const name = c.lower;
  const linear = name.endsWith("linear-gradient");
  const radial = name.endsWith("radial-gradient");
  const conic = name.endsWith("conic-gradient");
  const args: string[] = [];
  let colorStops = 0;
  let arg: string[] = [];
  let argHasColor = false;
  for (let i = 0; i <= comps.length; i++) {
    const comp = i < comps.length ? comps[i] : null;
    if (comp === null || comp.type === TK_COMMA) {
      if (arg.length === 0) return null;
      if (argHasColor) colorStops++;
      // The gradient line / ending shape argument (the first one, when it has no color).
      if (args.length === 0 && !argHasColor) {
        const text = arg.join(" ");
        if (linear && text === "to bottom") arg = [];
        else if (radial || conic) {
          if (arg.length >= 2 && arg[arg.length - 2] === "at" && arg[arg.length - 1] === "center") arg.length -= 2;
          if (radial) arg = arg.filter((w) => w !== "ellipse" && w !== "farthest-corner");
        }
        if (arg.length !== 0) args.push(arg.join(" "));
      } else args.push(arg.join(" "));
      arg = [];
      argHasColor = false;
      continue;
    }
    if (comp.type === COMP_SPACE) continue;
    let text: string | null = null;
    if (comp.type === TK_HASH || comp.type === TK_IDENT || comp.type === TK_FUNCTION) {
      text = normalizeColor(comp.text);
      if (text !== null) argHasColor = true;
    }
    if (text === null) {
      if (comp.type === TK_IDENT) text = comp.lower;
      else if (comp.type === TK_DIMENSION) text = formatNumber(comp.num) + comp.lower;
      else if (comp.type === TK_PERCENTAGE) text = formatNumber(comp.num) + "%";
      // A color stop's unitless 0 is the length 0px (WPT css/css-backgrounds/parsing/background-image-valid.html).
      else if (comp.type === TK_NUMBER) text = comp.num === 0 && argHasColor ? "0px" : formatNumber(comp.num);
      else if (comp.type === TK_FUNCTION) text = comp.lower + comp.text.slice(comp.lower.length);
      else text = comp.text;
    }
    arg.push(text);
  }
  // One color stop is enough (https://drafts.csswg.org/css-images-4/#color-stop-syntax).
  if (colorStops < 1) return null;
  return name + "(" + args.join(", ") + ")";
}

/** <paint> (fill, stroke; https://svgwg.org/svg2-draft/painting.html#SpecifyingPaint): single values normalized like jsdom, the rest kept. */
function normalizePaint(comps: Comp[]): string | null {
  const sig = significant(comps);
  // url(...) with a fallback (https://svgwg.org/svg2-draft/painting.html#SpecifyingPaint):
  // `url(#a) red` → `url("#a") red`.
  if (sig.length === 2 && (sig[0].type === TK_URL || (sig[0].type === TK_FUNCTION && sig[0].lower === "url"))) {
    const url = sig[0].type === TK_URL ? serializeUrl(sig[0].value) : normalizeComponent(sig[0], URL_GRAMMAR);
    const fallback = sig[1].type === TK_IDENT && sig[1].lower === "none" ? "none" : colorComp(sig[1]);
    if (url === null || fallback === null) return null;
    return url + " " + fallback;
  }
  if (sig.length !== 1) return null;
  const c = sig[0];
  switch (c.type) {
    case TK_IDENT:
      if (c.lower === "none" || c.lower === "context-fill" || c.lower === "context-stroke") return c.lower;
      return normalizeColor(c.text);
    case TK_URL:
      return serializeUrl(c.value);
    case TK_HASH:
      return normalizeColor(c.text);
    case TK_FUNCTION:
      if (c.lower === "url") return normalizeComponent(c, URL_GRAMMAR);
      return normalizeColor(c.text) ?? c.text;
  }
  return verbatimComps(comps);
}

/** <image> longhands without a validating grammar: a single url / gradient is normalized, the rest kept. */
function normalizeImageLoose(comps: Comp[]): string | null {
  const sig = significant(comps);
  if (sig.length === 1) {
    const c = sig[0];
    if (c.type === TK_URL) return serializeUrl(c.value);
    if (c.type === TK_IDENT) return c.lower === "none" ? "none" : c.text;
    if (c.type === TK_FUNCTION && GRADIENT_FUNCTIONS.has(c.lower)) return normalizeGradient(c) ?? c.text;
  }
  return verbatimComps(comps);
}

function verbatimComps(comps: Comp[]): string {
  let out = "";
  for (const c of comps) out += c.text;
  return out;
}

// --- font families --------------------------------------------------------------------------

// https://drafts.csswg.org/css-fonts-4/#generic-font-families
// oxfmt-ignore
const GENERIC_FAMILIES = new Set([
  "serif", "sans-serif", "cursive", "fantasy", "monospace", "system-ui", "emoji", "math", "fangsong",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded",
]);

/** A word that serializes as an identifier as is (https://drafts.csswg.org/cssom/#serialize-an-identifier, no escapes needed). */
function plainIdent(w: string): boolean {
  if (w === "") return false;
  let i = 0;
  if (w.charCodeAt(0) === 0x2d) {
    if (w.length === 1) return false;
    i = 1;
    if (w.charCodeAt(1) === 0x2d) i = 2;
    else if (!isIdentStart(w.charCodeAt(1))) return false;
  } else if (!isIdentStart(w.charCodeAt(0))) return false;
  for (; i < w.length; i++) if (!isIdentChar(w.charCodeAt(i))) return false;
  return true;
}

/**
 * A <family-name>: as its identifiers when it is a sequence of identifiers that would read back
 * as the same name (not a generic family or CSS-wide keyword), else as a string. Browsers and
 * WPT css/css-fonts/parsing/font-family-valid.html: `"New Century Schoolbook", serif` →
 * `New Century Schoolbook, serif`, `"inherit", "serif"` stays quoted.
 */
function serializeFamilyName(name: string): string {
  const lower = name.toLowerCase();
  if (!GENERIC_FAMILIES.has(lower) && !isCSSWideKeyword(lower) && lower !== "default") {
    const words = name.split(" ");
    if (words.every(plainIdent)) return name;
  }
  return serializeString(name);
}

/**
 * <family-name> | <generic-family> list (font-family, the font shorthand's tail) from
 * significant components; null when invalid. https://drafts.csswg.org/css-fonts-4/#font-family-prop
 */
export function serializeFamilyList(parts: Comp[]): string | null {
  const out: string[] = [];
  let words: string[] = [];
  let str: string | null = null;
  for (let i = 0; i <= parts.length; i++) {
    const p = i < parts.length ? parts[i] : null;
    if (p === null || p.type === TK_COMMA) {
      if (str !== null) out.push(serializeFamilyName(str));
      else if (words.length === 0) return null;
      else if (words.length === 1 && GENERIC_FAMILIES.has(words[0].toLowerCase())) out.push(words[0].toLowerCase());
      // <custom-ident>+: no CSS-wide keyword (revert-rule included), `default` or generic family
      // among them (WPT css/css-fonts/parsing/font-family-invalid.html: `cursive serif`).
      else if (words.some(excludedFamilyWord)) return null;
      else out.push(serializeFamilyName(words.join(" ")));
      words = [];
      str = null;
      continue;
    }
    if (p.type === TK_STRING) {
      if (str !== null || words.length !== 0) return null;
      str = p.value;
    } else if (p.type === TK_IDENT) {
      if (str !== null) return null;
      words.push(p.value);
    } else return null;
  }
  return out.join(", ");
}

function excludedFamilyWord(word: string): boolean {
  const lower = word.toLowerCase();
  return isCSSWideKeyword(lower) || lower === "revert-rule" || lower === "default" || GENERIC_FAMILIES.has(lower);
}

function normalizeFontFamily(comps: Comp[]): string | null {
  return serializeFamilyList(significant(comps));
}

/**
 * A descriptor value as written, with its top-level strings and URLs serialized
 * (https://drafts.csswg.org/cssom/#serialize-a-css-component-value); null when it cannot parse.
 */
export function serializeComponents(text: string): string | null {
  const comps = splitComponents(text.trim());
  if (comps === null || comps.length === 0) return null;
  let out = "";
  for (const c of comps) {
    out += c.type === TK_STRING ? serializeString(c.value) : c.type === TK_URL ? serializeUrl(c.value) : c.text;
  }
  return out;
}

/** https://drafts.csswg.org/cssom/#serialize-a-url */
export function serializeUrl(s: string): string {
  return "url(" + serializeString(s) + ")";
}

/** Value contains a var() / env() / attr() reference anywhere (pending-substitution value). */
export function containsVar(value: string): boolean {
  let i = value.indexOf("(");
  while (i !== -1) {
    if (i >= 3) {
      const c1 = value.charCodeAt(i - 1) | 32;
      if (c1 === 114) {
        // ...r( → var( or attr(
        const c2 = value.charCodeAt(i - 2) | 32;
        if (c2 === 97 && (value.charCodeAt(i - 3) | 32) === 118) return true;
        if (i >= 4 && c2 === 116 && (value.charCodeAt(i - 3) | 32) === 116 && (value.charCodeAt(i - 4) | 32) === 97)
          return true;
      } else if (c1 === 118 && (value.charCodeAt(i - 2) | 32) === 110 && (value.charCodeAt(i - 3) | 32) === 101) {
        // ...env(
        return true;
      }
    }
    i = value.indexOf("(", i + 1);
  }
  return false;
}

/**
 * Collapses the whitespace of a pending-substitution / unvalidated value like jsdom does
 * (trimmed, otherwise verbatim).
 */
function verbatim(value: string): string {
  return value.trim();
}

/** Grammar-specific normalizers for longhands that need more than the generic matcher. */
type Special = (comps: Comp[]) => string | null;

const DISPLAY_OUTSIDE = new Set(["block", "inline", "run-in"]);
const DISPLAY_INSIDE = new Set(["flow", "flow-root", "table", "flex", "grid", "ruby", "math"]);
// oxfmt-ignore
const DISPLAY_SINGLE = new Set([
  "none", "contents", "block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "flow-root",
  "list-item", "table", "inline-table", "table-row", "table-cell", "table-column", "table-column-group",
  "table-header-group", "table-footer-group", "table-row-group", "table-caption", "run-in", "ruby", "ruby-text",
  "ruby-base", "ruby-base-container", "ruby-text-container", "flow", "math", "-webkit-box", "-webkit-inline-box",
  "-moz-box", "-moz-inline-box", "inline-list-item", "-webkit-flex", "-webkit-inline-flex", "-ms-flexbox", "-ms-inline-flexbox", "-ms-grid", "-ms-inline-grid",
]);

/** https://drafts.csswg.org/css-display-3/#the-display-properties — multi-keyword values serialize to their short forms. */
function normalizeDisplay(comps: Comp[]): string | null {
  const words: string[] = [];
  for (const c of comps) {
    if (c.type === COMP_SPACE) continue;
    if (c.type !== TK_IDENT) return null;
    words.push(c.lower);
  }
  if (words.length === 1) return DISPLAY_SINGLE.has(words[0]) ? words[0] : null;
  if (words.length > 3) return null;
  let outside = "";
  let inside = "";
  let listItem = false;
  for (const w of words) {
    if (DISPLAY_OUTSIDE.has(w) && outside === "") outside = w;
    else if (DISPLAY_INSIDE.has(w) && inside === "") inside = w;
    else if (w === "list-item" && !listItem) listItem = true;
    else return null;
  }
  if (listItem && inside !== "" && inside !== "flow" && inside !== "flow-root") return null;
  if (outside === "") outside = "block";
  if (inside === "") inside = "flow";
  if (listItem) {
    const base = outside === "block" ? "" : outside + " ";
    return base + (inside === "flow-root" ? "flow-root " : "") + "list-item";
  }
  if (outside === "block") {
    if (inside === "flow") return "block";
    return inside;
  }
  if (outside === "inline") {
    if (inside === "flow") return "inline";
    if (inside === "flow-root") return "inline-block";
    if (inside === "table" || inside === "flex" || inside === "grid") return "inline-" + inside;
    return "inline " + inside;
  }
  return outside + (inside === "flow" ? "" : " " + inside);
}

/** https://drafts.csswg.org/css-content-3/#content-property — strings re-serialized, the rest verbatim. */
function normalizeContent(comps: Comp[]): string | null {
  let out = "";
  for (const c of comps) {
    if (c.type === COMP_SPACE) {
      out += " ";
      continue;
    }
    if (c.type === TK_COMMA) return null;
    if (c.type === TK_STRING) out += serializeString(c.value);
    else if (c.type === TK_URL) out += serializeUrl(c.value);
    else if (c.type === TK_IDENT)
      out +=
        isCSSWideKeyword(c.lower) || c.lower === "none" || c.lower === "normal" || c.lower.endsWith("-quote")
          ? c.lower
          : c.text;
    else out += c.text;
  }
  return out === "" ? null : out;
}

const URL_GRAMMAR = new Grammar(G_URL, new Set(), new Set(), 1);

/**
 * <opacity-value> (opacity, fill-/stroke-/flood-/stop-opacity): a percentage is the number it
 * stands for (https://drafts.csswg.org/css-color-4/#transparency: "50%" serializes as "0.5", WPT
 * css/css-color/parsing/opacity-valid.html).
 */
function normalizeOpacity(comps: Comp[]): string | null {
  const sig = significant(comps);
  if (sig.length !== 1) return null;
  const c = sig[0];
  if (c.type === TK_PERCENTAGE) return formatNumber(c.num / 100);
  return normalizeComponent(c, OPACITY_GRAMMAR);
}

// Percentages (handled above) and math functions resolving to one (`calc(25% * 2)` → `calc(50%)`).
const OPACITY_GRAMMAR = grammar("N P");
const OPACITY_PROPERTIES = new Set(["opacity", "fill-opacity", "stroke-opacity", "flood-opacity", "stop-opacity"]);

/** A component as CSSOM serializes it: canonical numbers and units, lowercase keywords, function arguments likewise. */
function canonicalComp(c: Comp): string {
  switch (c.type) {
    case TK_NUMBER:
      return formatNumber(c.num);
    case TK_PERCENTAGE:
      return formatNumber(c.num) + "%";
    case TK_DIMENSION:
      return formatNumber(c.num) + c.lower;
    case TK_IDENT:
      return c.lower;
    case TK_FUNCTION: {
      if (MATH_FUNCTIONS.has(c.lower)) return mathComp(c, M_ANY) ?? c.text;
      if (c.lower === "var" || c.lower === "env" || c.lower === "attr") return c.text;
      const inner = splitComponents(c.text.slice(c.text.indexOf("(") + 1, -1));
      if (inner === null) return c.text;
      let out = "";
      let pendingSpace = false;
      for (const i of inner) {
        if (i.type === COMP_SPACE) {
          pendingSpace = true;
          continue;
        }
        if (i.type === TK_COMMA) {
          out += ", ";
          pendingSpace = false;
          continue;
        }
        if (pendingSpace && out !== "" && !out.endsWith(", ")) out += " ";
        pendingSpace = false;
        out += canonicalComp(i);
      }
      return c.lower + "(" + out + ")";
    }
  }
  return c.text;
}

// https://drafts.csswg.org/css-easing-2/#typedef-easing-function
const EASING_KEYWORDS = new Set(["linear", "ease", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end"]);
const EASING_FUNCTIONS = new Set(["cubic-bezier", "steps", "linear"]);

function isZeroTime(t: string): boolean {
  return t === "0s" || t === "0ms";
}

/**
 * `transition` (https://drafts.csswg.org/css-transitions-2/#transition-shorthand-property),
 * stored as one declaration, serialized in canonical order (property, duration, easing, delay,
 * behavior) without the initial values that can be left out (`all`, `0s`, `ease`, `normal`):
 * WPT css/css-transitions/parsing/transition-valid.html (`all 1s` → `1s`,
 * `1s -3s cubic-bezier(0, -2, 1, 3) top` → `top 1s cubic-bezier(0, -2, 1, 3) -3s`).
 */
function normalizeTransition(comps: Comp[]): string | null {
  const items: string[] = [];
  let item: Comp[] = [];
  const sig = significant(comps);
  for (let i = 0; i <= sig.length; i++) {
    const c = i < sig.length ? sig[i] : null;
    if (c !== null && c.type !== TK_COMMA) {
      item.push(c);
      continue;
    }
    if (item.length === 0) return null;
    let property: string | null = null;
    let easing: string | null = null;
    let behavior: string | null = null;
    const times: string[] = [];
    for (const p of item) {
      if (p.type === TK_DIMENSION && TIME_UNITS.has(p.lower)) {
        if (times.length === 2) return null;
        if (times.length === 0 && p.num < 0) return null;
        times.push(formatNumber(p.num) + p.lower);
      } else if (p.type === TK_FUNCTION && MATH_FUNCTIONS.has(p.lower)) {
        if (times.length === 2) return null;
        const time = mathComp(p, G_TIME);
        if (time === null) return null;
        times.push(time);
      } else if (p.type === TK_IDENT && EASING_KEYWORDS.has(p.lower)) {
        if (easing !== null) return null;
        easing = p.lower;
      } else if (p.type === TK_FUNCTION && EASING_FUNCTIONS.has(p.lower)) {
        if (easing !== null) return null;
        easing = canonicalComp(p);
      } else if (p.type === TK_IDENT && (p.lower === "normal" || p.lower === "allow-discrete")) {
        if (behavior !== null) return null;
        behavior = p.lower;
      } else if (p.type === TK_IDENT && !isCSSWideKeyword(p.lower) && p.lower !== "default") {
        if (property !== null) return null;
        // <custom-ident> keeps its case; `all` and `none` are keywords.
        property = p.lower === "all" || p.lower === "none" ? p.lower : p.value;
      } else return null;
    }
    if (property === "none" && sig.some((x) => x.type === TK_COMMA)) return null;
    const out: string[] = [];
    if (property !== null && property !== "all") out.push(property);
    const duration = times[0] ?? "0s";
    const delay = times[1] ?? "0s";
    if (!isZeroTime(duration) || !isZeroTime(delay)) out.push(duration);
    if (easing !== null && easing !== "ease") out.push(easing);
    if (!isZeroTime(delay)) out.push(delay);
    if (behavior !== null && behavior !== "normal") out.push(behavior);
    items.push(out.length === 0 ? "all" : out.join(" "));
    item = [];
  }
  return items.join(", ");
}

/** A <length> component (0 → 0px, math functions simplified); null otherwise. */
export function lengthComp(c: Comp): string | null {
  if (c.type === TK_DIMENSION && LENGTH_UNITS.has(c.lower)) return formatNumber(c.num) + c.lower;
  if (c.type === TK_NUMBER && c.num === 0) return "0px";
  if (c.type === TK_FUNCTION && MATH_FUNCTIONS.has(c.lower)) return mathComp(c, G_LENGTH);
  return null;
}

/** A <color> component, serialized; null otherwise. */
function colorComp(c: Comp): string | null {
  if (c.type !== TK_IDENT && c.type !== TK_HASH && c.type !== TK_FUNCTION) return null;
  return normalizeColor(c.text);
}

/**
 * `box-shadow` (https://drafts.csswg.org/css-backgrounds-3/#box-shadow): `none | <shadow>#`,
 * <shadow> = <color>? && <length>{2,4} && inset?, the lengths adjacent and the blur radius not
 * negative. Serialized in canonical order: color, lengths (`0` → `0px`), `inset` (WPT
 * css/css-backgrounds/parsing/box-shadow-valid.html).
 */
function normalizeBoxShadow(comps: Comp[]): string | null {
  const sig = significant(comps);
  if (sig.length === 1 && sig[0].type === TK_IDENT && sig[0].lower === "none") return "none";
  const shadows: string[] = [];
  let item: Comp[] = [];
  for (let i = 0; i <= sig.length; i++) {
    const c = i < sig.length ? sig[i] : null;
    if (c !== null && c.type !== TK_COMMA) {
      item.push(c);
      continue;
    }
    if (item.length === 0) return null;
    let color: string | null = null;
    let inset = false;
    const lengths: string[] = [];
    // The lengths are one run: once a non-length follows them, no more lengths.
    let lengthsDone = false;
    for (const p of item) {
      const len = lengthComp(p);
      if (len !== null) {
        if (lengthsDone || lengths.length === 4) return null;
        if (lengths.length === 2 && p.type === TK_DIMENSION && p.num < 0) return null;
        lengths.push(len);
        continue;
      }
      if (lengths.length !== 0) lengthsDone = true;
      if (p.type === TK_IDENT && p.lower === "inset") {
        if (inset) return null;
        inset = true;
        continue;
      }
      const col = colorComp(p);
      if (col === null || color !== null) return null;
      color = col;
    }
    if (lengths.length < 2) return null;
    let out = color === null ? "" : color + " ";
    out += lengths.join(" ");
    if (inset) out += " inset";
    shadows.push(out);
    item = [];
  }
  return shadows.join(", ");
}

/**
 * `outline` (https://drafts.csswg.org/css-ui-4/#outline): `<'outline-width'> || <'outline-style'>
 * || <'outline-color'>`, kept as one declaration, serialized width, style, color with each part
 * normalized (`1px solid #f00` → `1px solid rgb(255, 0, 0)`, `dashed thin` → `thin dashed`; WPT
 * css/css-ui/parsing/outline-valid.html).
 */
function normalizeOutline(comps: Comp[]): string | null {
  const sig = significant(comps);
  if (sig.length === 0 || sig.length > 3) return null;
  let width: string | null = null;
  let style: string | null = null;
  let color: string | null = null;
  const gw = grammarFor("outline-width");
  const gs = grammarFor("outline-style");
  const gc = grammarFor("outline-color");
  for (const c of sig) {
    if (c.type === TK_COMMA || c.type === TK_DELIM) return null;
    let v: string | null;
    if (width === null && (v = normalizeComponent(c, gw)) !== null) width = v;
    else if (style === null && (v = normalizeComponent(c, gs)) !== null) style = v;
    else if (color === null && (v = normalizeComponent(c, gc)) !== null) color = v;
    else return null;
  }
  const out: string[] = [];
  if (width !== null) out.push(width);
  if (style !== null) out.push(style);
  if (color !== null) out.push(color);
  return out.join(" ");
}

const SPECIAL: Record<string, Special> = {
  outline: normalizeOutline,
  "box-shadow": normalizeBoxShadow,
  transition: normalizeTransition,
  opacity: normalizeOpacity,
  "fill-opacity": normalizeOpacity,
  "stroke-opacity": normalizeOpacity,
  "flood-opacity": normalizeOpacity,
  "stop-opacity": normalizeOpacity,
  display: normalizeDisplay,
  "font-family": normalizeFontFamily,
  content: normalizeContent,
  fill: normalizePaint,
  stroke: normalizePaint,
  "list-style-image": normalizeImageLoose,
  "border-image-source": normalizeImageLoose,
  "mask-image": normalizeImageLoose,
  "-webkit-mask-image": normalizeImageLoose,
};

/** One property's normalizeLonghand memo, with the grammar facts fastLonghand asks for on every miss. */
export interface PropNormCache {
  values: Map<string, string | null>;
  /** 1-entry MRU cache for consecutive repeated values (e.g. styling N list/table items identically). */
  lastIn: string;
  lastOut: string | null;
  /** grammarFor(name).types and .keywords. */
  types: number;
  keywords: Set<string>;
  /** The property has a SPECIAL normalizer. */
  special: boolean;
  /** The property is one of OPACITY_PROPERTIES. */
  opacity: boolean;
}

/**
 * normalizeLonghand results per property, then per value: it is a pure function, and inline
 * styles set the same values over and over (React style props, positioning libraries writing
 * left/top on every update). A property's map is dropped once it holds 256 non-fast values.
 */
const normalizedValues = new Map<string, PropNormCache>();

export function propNormCache(name: string): PropNormCache {
  let entry = normalizedValues.get(name);
  if (entry === undefined) {
    const g = grammarFor(name);
    entry = {
      values: new Map(),
      lastIn: "",
      lastOut: null,
      types: g.types,
      keywords: g.keywords,
      special: SPECIAL[name] !== undefined,
      opacity: OPACITY_PROPERTIES.has(name),
    };
    normalizedValues.set(name, entry);
  }
  return entry;
}

/**
 * Parses and normalizes a longhand value. Returns the specified-value serialization or null
 * if the value is invalid for the property. `name` must be a lowercase property name (or a
 * custom property).
 */
export function normalizeLonghand(name: string, value: string): string | null {
  return normalizeLonghandWithEntry(name, value, propNormCache(name));
}

/**
 * normalizeLonghand with the property's PropNormCache already looked up (CSSStyleDeclaration's
 * named setters cache it in their closure). Numeric/dimension/percentage inputs and pure-keyword
 * properties go straight to fastLonghandWithEntry without hashing or probing `entry.values`, so
 * changing coordinates (left/top/width) never pay Map misses or thrash the memo.
 */
export function normalizeLonghandWithEntry(name: string, value: string, entry: PropNormCache): string | null {
  if (value === entry.lastIn) return entry.lastOut;
  const n = value.length;
  if (n === 0) return null;
  const c0 = value.charCodeAt(0);
  const byValue = entry.values;
  if ((c0 >= 48 && c0 <= 57) || c0 === 45 || (byValue.size === 0 && c0 >= 97 && c0 <= 122)) {
    const fast = fastLonghandWithEntry(name, value, entry);
    if (fast !== undefined) {
      if (n <= 64) {
        entry.lastIn = value;
        entry.lastOut = fast;
      }
      return fast;
    }
  }
  const hit = byValue.get(value);
  if (hit !== undefined) {
    if (n <= 64) {
      entry.lastIn = value;
      entry.lastOut = hit;
    }
    return hit;
  }
  if (c0 >= 97 && c0 <= 122 && byValue.size !== 0) {
    const fast = fastLonghandWithEntry(name, value, entry);
    if (fast !== undefined) {
      if (byValue.size < 64) byValue.set(value, fast);
      if (n <= 64) {
        entry.lastIn = value;
        entry.lastOut = fast;
      }
      return fast;
    }
  }
  const result = normalizeLonghandValue(name, value);
  if (byValue.size === 256) byValue.clear();
  byValue.set(value, result);
  if (n <= 64) {
    entry.lastIn = value;
    entry.lastOut = result;
  }
  return result;
}

/**
 * normalizeLonghand's memo misses for the values React and floating-ui write most: one canonical
 * number, percentage or dimension (`12px`, `0.5`, `-50%`) or one lowercase ASCII keyword
 * (`absolute`, `inline-block`), checked against the property's grammar the way
 * normalizeComponent does, without tokenizing the value. A canonical number is one formatNumber
 * prints back unchanged: no `+`, no leading or trailing zeros, at most 15 digits, not below 1e-6
 * and not -0. Undefined means "take the full path"; the value is otherwise the result (or "0px"
 * for a bare 0 where only lengths are allowed). Base UI's interaction tests spent 61 ms in
 * normalizing values the memo had not seen, which each worker starts without, and a positioned
 * element's changing left/top miss it on every write.
 */
export function fastLonghand(name: string, value: string): string | undefined {
  return fastLonghandWithEntry(name, value, propNormCache(name));
}

/** fastLonghand with the property's grammar facts already looked up (PropNormCache). */
function fastLonghandWithEntry(name: string, value: string, entry: PropNormCache): string | undefined {
  const n = value.length;
  if (n === 0) return undefined;
  let c = value.charCodeAt(0);
  if (c >= 97 && c <= 122) {
    for (let i = 1; i < n; i++) {
      c = value.charCodeAt(i);
      if ((c < 97 || c > 122) && c !== 45) return undefined;
    }
    if (isCSSWideKeyword(value)) return value;
    if (name === "display") return DISPLAY_SINGLE.has(value) ? value : undefined;
    if (entry.special) return undefined;
    return entry.types === G_ANY || entry.keywords.has(value) ? value : undefined;
  }
  const negative = c === 45;
  let i = negative ? 1 : 0;
  if (i >= n) return undefined;
  const firstDigit = negative ? value.charCodeAt(1) : c;
  if (firstDigit < 48 || firstDigit > 57) return undefined;
  const intStart = i++;
  while (i < n && (c = value.charCodeAt(i)) >= 48 && c <= 57) i++;
  const intDigits = i - intStart;
  const intIsZero = firstDigit === 48;
  if (intIsZero && intDigits > 1) return undefined;
  let digits = intDigits;
  let integer = true;
  if (i < n && c === 46) {
    const fracStart = ++i;
    while (i < n && (c = value.charCodeAt(i)) >= 48 && c <= 57) i++;
    if (i === fracStart || value.charCodeAt(i - 1) === 48) return undefined;
    if (intIsZero) {
      let zeros = 0;
      while (value.charCodeAt(fracStart + zeros) === 48) zeros++;
      if (zeros >= 6) return undefined;
    }
    digits += i - fracStart;
    integer = false;
  }
  if (digits > 15 || (negative && intIsZero && integer)) return undefined;
  // Opacity's plain numbers stay on the fast path (React writes them); its percentages do not.
  const opacity = entry.opacity;
  if (entry.special && !opacity) return undefined;
  const types = entry.types;
  const unitStart = i;
  if (unitStart < n) {
    if (c === 37) {
      if (unitStart + 1 !== n || opacity) return undefined;
      if (types === G_ANY) return value;
      return (types & G_PERCENT) !== 0 && !(negative && (types & G_NONNEG) !== 0) ? value : undefined;
    }
    if (unitStart + 2 === n && c === 112 && value.charCodeAt(unitStart + 1) === 120) {
      if (types === G_ANY) return value;
      return (types & G_LENGTH) !== 0 && !(negative && (types & G_NONNEG) !== 0) ? value : undefined;
    }
    while (i < n && (c = value.charCodeAt(i)) >= 97 && c <= 122) i++;
    if (i !== n) return undefined;
    if (types === G_ANY) return value;
    if (negative && (types & G_NONNEG) !== 0) return undefined;
    const unit = value.slice(unitStart);
    if ((types & G_LENGTH) !== 0 && LENGTH_UNITS.has(unit)) return value;
    if ((types & G_TIME) !== 0 && TIME_UNITS.has(unit)) return value;
    if ((types & G_ANGLE) !== 0 && ANGLE_UNITS.has(unit)) return value;
    return undefined;
  }
  if (types === G_ANY) return value;
  if (negative && (types & G_NONNEG) !== 0) return undefined;
  if ((types & G_INTEGER) !== 0 && integer) return value;
  if ((types & G_NUMBER) !== 0) return value;
  return intIsZero && integer && (types & G_LENGTH) !== 0 ? "0px" : undefined;
}

/** The full path of normalizeLonghand (tokenize, then match the grammar); exported for tests. */
export function normalizeLonghandValue(name: string, value: string): string | null {
  const v = value.trim();
  if (v === "") return null;
  const comps = splitComponents(v);
  if (comps === null) return null;
  if (comps.length === 1 && comps[0].type === TK_IDENT && isCSSWideKeyword(comps[0].lower)) return comps[0].lower;
  if (containsVar(v)) return verbatim(v);
  const special = SPECIAL[name];
  if (special !== undefined) return special(comps);
  const g = grammarFor(name);
  if (g.types === G_ANY) return hasMathFunction(v) ? simplifyMathIn(v) : verbatim(v);
  return normalizeComps(comps, g);
}

/** Matches a component list against a (possibly repeated) grammar. */
export function normalizeComps(comps: Comp[], g: Grammar): string | null {
  let out = "";
  let n = 0;
  let sep = "";
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i];
    if (c.type === COMP_SPACE) continue;
    if (c.type === TK_COMMA && (g.types & G_LIST) !== 0) {
      if (n === 0) return null;
      n = 0;
      sep = ", ";
      continue;
    }
    if (++n > g.max) return null;
    if (c.type === TK_COMMA || c.type === TK_DELIM) return null;
    const s = normalizeComponent(c, g);
    if (s === null) return null;
    out = out === "" ? s : out + (n === 1 ? sep : " ") + s;
  }
  return n === 0 ? null : out;
}

/** Custom property values are kept verbatim (trimmed) — https://drafts.csswg.org/css-variables-2/#serializing-custom-props */
export function normalizeCustom(value: string): string | null {
  const n = value.length;
  if (n === 0) return null;
  const c0 = value.charCodeAt(0);
  const cLast = value.charCodeAt(n - 1);
  const v = c0 > 0x20 && c0 < 0x7f && cLast > 0x20 && cLast < 0x7f ? value : value.trim();
  if (v === "") return null;
  // Custom properties accept `!`/`;`-free arbitrary tokens (including blocks); only tokenize
  // when `;` or `!` is present to distinguish top-level delimiters from strings/parens/urls.
  if ((v.indexOf(";") !== -1 || v.indexOf("!") !== -1) && splitComponents(v) === null) return null;
  return v;
}

/** Re-exported token type ids used by shorthand parsers. */
export {
  TK_COMMA,
  TK_DELIM,
  TK_DIMENSION,
  TK_FUNCTION,
  TK_HASH,
  TK_IDENT,
  TK_NUMBER,
  TK_PERCENTAGE,
  TK_STRING,
  TK_URL,
};
