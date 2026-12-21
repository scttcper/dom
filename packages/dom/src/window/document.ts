// Document members that depend on the browsing context / window rather than the node tree.
// Installed on Document.prototype from here so the window area owns their behavior.
//
// https://html.spec.whatwg.org/#the-document-object

import { Document } from "../nodes/Document.ts";
import type { Location } from "./Location.ts";
import { documentParseHTMLUnsafe } from "./fallbacks.ts";
import { isDesignModeEnabled, setDesignModeEnabled } from "../html/shared.ts";
import { asciiLowercase } from "../nodes/attributes.ts";
import { $options, $url, $window } from "../keys.ts";

const members: PropertyDescriptorMap = {
  /** https://html.spec.whatwg.org/#dom-document-cookie — cookie-averse documents return "". */
  cookie: {
    get(this: Document): string {
      const win = this[$window];
      return win === null ? "" : win._cookieStore.get(win[$url]);
    },
    set(this: Document, value: string) {
      const win = this[$window];
      if (win !== null) win._cookieStore.set(String(value), win[$url]);
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-referrer */
  referrer: {
    get(this: Document): string {
      return this[$window]?.[$options].referrer ?? "";
    },
  },
  /**
   * https://html.spec.whatwg.org/#dom-document-currentscript — the script element being executed,
   * which is always null here: scripts never run (docs/deviations.md).
   */
  currentScript: {
    get(): null {
      return null;
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-readystate — documents are fully loaded. */
  readyState: {
    get(): string {
      return "complete";
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-visibilitystate */
  visibilityState: {
    get(): string {
      return "visible";
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-hidden */
  hidden: {
    get(): boolean {
      return false;
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-location */
  location: {
    get(this: Document): Location | null {
      return this[$window]?.location ?? null;
    },
    set(this: Document, value: string) {
      const win = this[$window];
      if (win !== null) win.location.href = value;
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-lastmodified */
  lastModified: {
    get(): string {
      const d = new Date();
      const p = (n: number) => String(n).padStart(2, "0");
      return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    },
  },
  /** https://html.spec.whatwg.org/#dom-document-domain */
  domain: {
    get(this: Document): string {
      return this[$window]?.[$url].hostname ?? "";
    },
    set() {},
  },
  /** https://html.spec.whatwg.org/#dom-document-designmode */
  designMode: {
    get(this: Document): string {
      return isDesignModeEnabled(this) ? "on" : "off";
    },
    set(this: Document, value: string) {
      // Step 1: ASCII case-insensitive "on" enables; step 2: "off" disables; other values do
      // nothing. No selection reset or focus change: there is no editing UI.
      const v = asciiLowercase(String(value));
      if (v === "on") setDesignModeEnabled(this, true);
      else if (v === "off") setDesignModeEnabled(this, false);
    },
  },
};

for (const name of Object.keys(members)) {
  Object.defineProperty(Document.prototype, name, { ...members[name], enumerable: true, configurable: true });
}

// https://html.spec.whatwg.org/#dom-parsehtmlunsafe (static)
Object.defineProperty(Document, "parseHTMLUnsafe", {
  value: documentParseHTMLUnsafe,
  writable: true,
  enumerable: true,
  configurable: true,
});
