// Canonical color comparison for toHaveStyle: `red`, `#f00`, `rgb(255 0 0)` and
// `hsl(0 100% 50%)` all canonicalize to the same key, so a test passes whether the DOM
// serializes colors as authored (jsdom <= 26, happy-dom, @ctrl/dom) or as rgb() (jsdom 30).
// Delegates parsing to @ctrl/dom's CSS color parser.

import { canonicalColor } from "@ctrl/dom/internal";

export { canonicalColor };

/** Whether two style values are the same single color in different serializations. */
export function sameColor(expected: unknown, received: unknown): boolean {
  const a = canonicalColor(expected);
  return a !== null && a === canonicalColor(received);
}
