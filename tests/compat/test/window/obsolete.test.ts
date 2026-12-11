/**
 * Obsolete features that must exist and do nothing — differential against jsdom.
 *
 * Spec: HTML Standard §16.3 "Other elements, attributes and APIs" — https://html.spec.whatwg.org/#other-elements,-attributes-and-apis
 *   - document.clear(), captureEvents(), releaseEvents(): https://html.spec.whatwg.org/#dom-document-clear
 *   - window.external:                                    https://html.spec.whatwg.org/#dom-external
 */
import { describe } from "vitest";
import { differential } from "../../src/harness.ts";

describe("obsolete Document methods — https://html.spec.whatwg.org/#dom-document-clear", () => {
  differential("clear(), captureEvents() and releaseEvents() return undefined and leave the document alone", (w) => {
    const d = w.document;
    d.body.innerHTML = "<p>kept</p>";
    return {
      results: [d.clear(), d.captureEvents(), d.releaseEvents()],
      body: d.body.innerHTML,
    };
  });
});

describe("window.external — https://html.spec.whatwg.org/#dom-external", () => {
  differential("is an External whose methods do nothing, the same object on every read", (w) => {
    const e = w.external;
    return {
      isExternal: e instanceof w.External,
      same: e === w.external,
      results: [e.AddSearchProvider(), e.IsSearchProviderInstalled()],
    };
  });

  differential("[Replaceable]: assigning defines an own data property", (w) => {
    w.external = 1;
    return { value: w.external, own: Object.hasOwn(w, "external") };
  });
});
