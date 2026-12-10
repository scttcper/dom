/**
 * matchMedia, MediaQueryList and MediaQueryListEvent — differential against jsdom, which added
 * them in 31.1 (the "jsdom" compat profile exposes ours from then on).
 *
 * Spec: CSSOM View
 *   - matchMedia:            https://drafts.csswg.org/cssom-view/#dom-window-matchmedia
 *   - MediaQueryList:        https://drafts.csswg.org/cssom-view/#the-mediaquerylist-interface
 *   - MediaQueryListEvent:   https://drafts.csswg.org/cssom-view/#the-mediaquerylistevent-interface
 * Media Queries Level 5: https://drafts.csswg.org/mediaqueries-5/#media
 */
import { describe } from "vitest";
import { differential } from "../../src/harness.ts";

describe("matchMedia — https://drafts.csswg.org/cssom-view/#dom-window-matchmedia", () => {
  differential("evaluates against the 1024×768 screen both windows report", (w) =>
    [
      "(min-width: 1000px)",
      "(max-width: 600px)",
      "(width > 1023px) and (height <= 768px)",
      "screen",
      "print",
      "(orientation: landscape)",
      "(prefers-color-scheme: dark)",
      "(prefers-reduced-motion: reduce)",
      "not all and (min-width: 2000px)",
    ].map((query) => [w.matchMedia(query).media, w.matchMedia(query).matches]),
  );

  differential(
    "a MediaQueryList is an EventTarget with media, matches, onchange and the legacy listener methods",
    (w) => {
      const mql = w.matchMedia("(min-width: 1px)");
      return {
        eventTarget: mql instanceof w.EventTarget,
        tag: Object.prototype.toString.call(mql),
        onchange: mql.onchange,
        methods: [typeof mql.addListener, typeof mql.removeListener],
        ownKeys: Object.keys(mql),
      };
    },
  );
});

describe("MediaQueryListEvent — https://drafts.csswg.org/cssom-view/#the-mediaquerylistevent-interface", () => {
  differential("the constructor defaults media to '' and matches to false; both are prototype getters", (w) => {
    const plain = new w.MediaQueryListEvent("change");
    const init = new w.MediaQueryListEvent("change", { media: "(x)", matches: 1 });
    return {
      plain: [plain.media, plain.matches],
      init: [init.media, init.matches],
      ownKeys: Object.keys(init),
      prototype: ["media", "matches"].map(
        (name) => typeof Object.getOwnPropertyDescriptor(w.MediaQueryListEvent.prototype, name)?.get,
      ),
      tag: Object.prototype.toString.call(init),
      length: w.MediaQueryListEvent.length,
    };
  });
});
