// Per-document count of elements carrying a non-empty `style` attribute (F_HAS_STYLE_ATTR
// transitions, including adoption and cloning). Lets hasAuthorStyles() answer "no inline
// styles anywhere" in O(1). Elements are not uncounted when they are removed from the tree, so
// a non-zero count is conservative (callers then confirm with a cached walk).

import type { Document } from "../nodes/Document.ts";
import { $inlineStyleCount } from "../keys.ts";

export function noteInlineStyle(doc: Document, delta: number): void {
  doc[$inlineStyleCount] += delta;
}

export function inlineStyleCount(doc: Document): number {
  return doc[$inlineStyleCount];
}
