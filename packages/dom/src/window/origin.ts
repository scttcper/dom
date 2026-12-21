// https://html.spec.whatwg.org/#concept-settings-object-origin
//
// A window's origin is its document's origin. Documents of nested browsing contexts that are
// about:blank or about:srcdoc inherit their creator's origin
// (https://html.spec.whatwg.org/#determining-the-origin, "If url is about:srcdoc" /
// "If url matches about:blank and sourceSnapshotParams's ... initiator origin"), which for an
// iframe's initial document is its parent document's origin. Without that, an iframe's
// localStorage, sessionStorage and postMessage would see an opaque ("null") origin.

import type { Window } from "./Window.ts";
import { $parentWindow, $url } from "../keys.ts";

/** https://html.spec.whatwg.org/#matches-about:blank */
export function inheritsAboutBase(url: string): boolean {
  return url === "about:srcdoc" || /^about:blank(?:[?#]|$)/.test(url);
}

/** A detached frame retains its origin without keeping its parent window alive. */
export const detachedOrigins = new WeakMap<Window, string>();

/** @internal The serialized origin of `window`'s document. */
export function windowOrigin(window: Window): string {
  let w = window;
  while (w[$parentWindow] !== null && inheritsAboutBase(w[$url].href)) w = w[$parentWindow];
  return detachedOrigins.get(w) ?? w[$url].origin;
}

/** https://html.spec.whatwg.org/#navigable-top-level-traversable (of a window's browsing context) */
export function topWindow(window: Window): Window {
  let w = window;
  while (w[$parentWindow] !== null) w = w[$parentWindow];
  return w;
}
