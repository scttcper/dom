// Style reads needed by the accessibility computations: `display: none`, computed
// `visibility`, whether an element's computed `display` is `inline` (accname uses it to
// decide whether children are separated by a space), and `::before`/`::after` content.
//
// Specs:
//   https://drafts.csswg.org/css-display/#the-display-properties
//   https://drafts.csswg.org/css-display/#visibility (visibility is inherited)
//   https://drafts.csswg.org/css-content-3/#content-property
//
// All reads go through the css area's fast API (`@ctrl/dom/internal`, src/css/internal.ts):
// per-element records stamped with Document._version/_styleVersion, and with no author
// styles a plain inline-style + UA-default check without rule matching.
//
// The UA defaults are the css area's, which follow the HTML and SVG rendering rules
// (https://html.spec.whatwg.org/#rendering, https://svgwg.org/svg2-draft/styling.html#UAStyleSheet):
// SVG's title/desc/defs/… and (with scripting) noscript are display:none, and select, textarea,
// meter and progress are inline-block, so accname separates them with spaces. jsdom ≤30's
// stylesheet differed on all of these, and jsdom 31 still renders an SVG title and leaves
// textarea/meter/progress inline (docs/deviations.md "Accessibility").

import {
  computedValue,
  computedVisibility,
  pseudoContent,
  styledDisplay,
  uaDisplay,
  type NodeImpl,
} from "@ctrl/dom/internal";

/** Computed `display` is `none` (the element itself; `display` is not inherited). */
export { isDisplayNone } from "@ctrl/dom/internal";

/** Computed `display` is exactly `inline` (accname: inline children are not space-separated). */
export function isDisplayInline(impl: NodeImpl): boolean {
  return (styledDisplay(impl) ?? uaDisplay(impl)) === "inline";
}

/**
 * Computed `visibility` is exactly `hidden` (inherited). `collapse` does not count: Testing
 * Library and dom-accessibility-api compare against "hidden" only.
 */
export function isVisibilityHidden(impl: NodeImpl): boolean {
  return computedVisibility(impl) === "hidden";
}

/**
 * dom-accessibility-api's text of a computed `content`: a value that starts and ends with a
 * quote, with the outer quotes sliced off; anything else is "".
 */
export function quotedContent(content: string): string {
  return /^["'].*["']$/.test(content) ? content.slice(1, -1) : "";
}

/** `quotedContent` of an element's `::before` / `::after`. */
export function pseudoText(impl: NodeImpl, pseudo: "::before" | "::after"): string {
  // Cheap guard: no author rule targets this pseudo-element → no generated text. `content: ""` and
  // attr()-only values with empty attributes are "" here and in dom-accessibility-api's extraction.
  if (pseudoContent(impl, pseudo) === "") return "";
  return quotedContent(computedValue(impl, "content", pseudo));
}
