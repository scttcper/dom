/**
 * A style element's sheet when its text arrives in pieces.
 *
 * Emotion's development mode appends one text node per rule to a `<style>`. HTMLStyleElement
 * (src/html/resources.ts) then hands the new node's text to the existing sheet instead of
 * rebuilding it (CSSStyleSheet._appendChunk), as long as nothing has seen the sheet and the node is
 * appended last. After any other change the sheet is parsed from the element's children when
 * something first reads its rules (the `[$rules]` getter of CSSStyleSheet). However the text got
 * there, the style block's sheet is defined by the element's child text content alone, so each
 * delivery here is compared with a second document whose style element is given the same text in
 * one assignment: the same rules, and the same computed styles.
 *
 * Specs:
 *   HTML §4.2.6 The style element, update a style block — https://html.spec.whatwg.org/#update-a-style-block
 *   HTML §2.1.3 child text content — https://html.spec.whatwg.org/#child-text-content
 *   CSSOM §6.2 CSS style sheets, §6.4 CSS rules — https://drafts.csswg.org/cssom/#css-style-sheets
 *   CSS Syntax 3 §5 parsing — https://drafts.csswg.org/css-syntax-3/#parsing
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { createWindow } from "@ctrl/dom";

/* eslint-disable @typescript-eslint/no-explicit-any */

const CLASSES = ["a", "b", "c", "sm:p-4", "w-[240px]"];
const DECLARATIONS = [
  "display:none",
  "display:flex",
  "visibility:hidden",
  "pointer-events:none",
  "color:red",
  "color:var(--a, blue)",
  "--a:green",
  "margin:1px 2px",
  'content:"}{"',
  "width:calc(1px + 2px)",
];
const PROPERTIES = ["display", "visibility", "pointer-events", "color", "--a", "margin-left", "content", "width"];
const BODY = CLASSES.map(
  (c) => `<div class="${c}"><span class="${CLASSES[(c.length * 3) % CLASSES.length]}"></span></div>`,
).join("");

function random(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => (s = (s * 1664525 + 1013904223) >>> 0) % n;
}

function rules(pick: (n: number) => number): string[] {
  const escape = (c: string) => c.replace(/[:[\]]/g, "\\$&");
  return Array.from({ length: 4 + pick(8) }, () => {
    const rule = `.${escape(CLASSES[pick(CLASSES.length)])}{${DECLARATIONS[pick(DECLARATIONS.length)]};${DECLARATIONS[pick(DECLARATIONS.length)]}}`;
    return [rule, rule, rule, `@media (min-width:1px){${rule}}`, `/* a } comment */${rule}`][pick(5)];
  });
}

function page(): { window: any; document: any; style: any } {
  const window: any = createWindow({ html: `<!doctype html><html><head></head><body>${BODY}</body></html>` });
  onTestFinished(() => window.close());
  const style = window.document.head.appendChild(window.document.createElement("style"));
  return { window, document: window.document, style };
}

function observe(window: any, style: any): { rules: string[]; computed: string[] } {
  return {
    computed: Array.from(window.document.body.querySelectorAll("*"), (el) => {
      const computed = window.getComputedStyle(el);
      return PROPERTIES.map((p) => computed.getPropertyValue(p)).join("|");
    }),
    rules: Array.from(style.sheet.cssRules, (rule: any) => rule.cssText),
  };
}

type Page = { window: any; document: any; style: any };
type Pick = (n: number) => number;

/** What script can do to a style element between two inserts, reads of its sheet and styles included. */
const EDITS: ReadonlyArray<(p: Page, rule: string, pick: Pick) => void> = [
  (p, rule, pick) => p.style.insertBefore(text(p, rule), p.style.childNodes[pick(p.style.childNodes.length + 1)]),
  (p, rule, pick) => p.style.insertBefore(text(p, rule), p.style.childNodes[pick(p.style.childNodes.length + 1)]),
  (p, rule) => p.style.append(text(p, rule)),
  (p, rule) => p.style.prepend(text(p, rule)),
  (p, rule) => p.style.append(p.document.createComment(rule)),
  (p, rule) => p.style.replaceChildren(...p.style.childNodes, text(p, rule), text(p, rule)),
  (p) => p.style.firstChild?.remove(),
  (p, _rule, pick) => p.style.childNodes[pick(p.style.childNodes.length)]?.remove(),
  (p, rule) => p.style.firstChild?.appendData(rule),
  (p, rule, pick) => p.style.childNodes[pick(p.style.childNodes.length)]?.replaceData(0, 3, rule),
  (p, _rule, pick) => p.style.append(p.style.childNodes[pick(p.style.childNodes.length)] ?? ""),
  (p) => p.style.normalize(),
  (p) => p.document.documentElement.append(p.style),
  (p) => p.document.head.append(p.style),
  (p) => (p.style.disabled = true),
  (p) => p.window.getComputedStyle(p.document.body.firstChild).color,
  (p) => p.window.getComputedStyle(p.document.body.lastChild).display,
  (p) => p.document.body.firstChild.checkVisibility({ visibilityProperty: true }),
];

type Delivery = (
  page: { window: any; document: any; style: any },
  rules: string[],
  pick: (n: number) => number,
) => void;
const text = (p: { document: any }, data: string) => p.document.createTextNode(data);

const DELIVERIES: Record<string, Delivery> = {
  "one text node per rule": (p, list) => {
    for (const rule of list) p.style.append(text(p, rule));
  },
  "each rule split across two text nodes": (p, list, pick) => {
    for (const rule of list) {
      const cut = pick(rule.length + 1);
      p.style.append(text(p, rule.slice(0, cut)));
      p.style.append(text(p, rule.slice(cut)));
    }
  },
  "a computed style read between the appends": (p, list) => {
    for (const rule of list) {
      p.style.append(text(p, rule));
      void p.window.getComputedStyle(p.document.body.firstChild).display;
    }
  },
  "a computed style read in the middle of a rule": (p, list, pick) => {
    for (const rule of list) {
      const cut = 1 + pick(rule.length - 1);
      p.style.append(text(p, rule.slice(0, cut)));
      void p.window.getComputedStyle(p.document.body.firstChild).display;
      p.style.append(text(p, rule.slice(cut)));
    }
  },
  "style.sheet read half way": (p, list) => {
    const half = list.length >> 1;
    for (const rule of list.slice(0, half)) p.style.append(text(p, rule));
    void p.style.sheet.cssRules.length;
    for (const rule of list.slice(half)) p.style.append(text(p, rule));
  },
  "document.styleSheets read half way": (p, list) => {
    const half = list.length >> 1;
    for (const rule of list.slice(0, half)) p.style.append(text(p, rule));
    void p.document.styleSheets.length;
    for (const rule of list.slice(half)) p.style.append(text(p, rule));
  },
  "an earlier text node edited afterwards": (p, list) => {
    for (const rule of list) p.style.append(text(p, rule));
    p.style.firstChild.data = ".a{color:purple}";
    p.style.append(text(p, ".b{color:orange}"));
  },
  "a text node removed from the middle": (p, list) => {
    for (const rule of list) p.style.append(text(p, rule));
    p.style.childNodes[1].remove();
    p.style.append(text(p, ".b{color:orange}"));
  },
  "a text node inserted at the start": (p, list) => {
    for (const rule of list) p.style.append(text(p, rule));
    p.style.prepend(text(p, ".a{color:purple}"));
    p.style.append(text(p, ".b{color:orange}"));
  },
  "every text node inserted before the ones already there": (p, list) => {
    for (const rule of list) p.style.prepend(text(p, rule));
  },
  "text nodes inserted in the middle, with a computed style read between some": (p, list, pick) => {
    for (const rule of list) {
      p.style.insertBefore(text(p, rule), p.style.childNodes[pick(p.style.childNodes.length + 1)]);
      p.style.insertBefore(text(p, ".c{color:teal}"), p.style.childNodes[1]);
      void p.window.getComputedStyle(p.document.body.firstChild).display;
    }
  },
  "one text node whose data grows": (p, list) => {
    p.style.append(text(p, ""));
    for (const rule of list) p.style.firstChild.data += rule;
  },
  "a text node split in two": (p, list, pick) => {
    p.style.append(text(p, list.join("")));
    void p.window.getComputedStyle(p.document.body.firstChild).display;
    p.style.firstChild.splitText(pick(list[0].length));
  },
  "seeded edits, moves and style reads": (p, list, pick) => {
    for (const rule of [...list, ...list, ...list]) EDITS[pick(EDITS.length)](p, rule, pick);
    p.style.prepend(text(p, list[0]));
  },
  "seeded edits, moves and style reads after document.styleSheets was read": (p, list, pick) => {
    void p.document.styleSheets.length;
    for (const rule of [...list, ...list, ...list]) EDITS[pick(EDITS.length)](p, rule, pick);
    p.style.prepend(text(p, list[0]));
  },
  "comment nodes between the text nodes": (p, list) => {
    for (const rule of list) {
      p.style.append(text(p, rule));
      p.style.append(p.document.createComment(".a{display:none}"));
    }
  },
  "an unterminated comment closed by a later node": (p, list) => {
    p.style.append(text(p, "/* open "));
    p.style.append(text(p, `${list[0]} */`));
    for (const rule of list) p.style.append(text(p, rule));
  },
  "an unclosed rule closed by a later node": (p, list) => {
    p.style.append(text(p, ".a{color:purple;"));
    p.style.append(text(p, "margin:3px"));
    p.style.append(text(p, "}"));
    for (const rule of list) p.style.append(text(p, rule));
  },
  "a fragment of two text nodes": (p, list) => {
    for (const rule of list) {
      const fragment = p.document.createDocumentFragment();
      fragment.append(text(p, rule), text(p, ".c{color:teal}"));
      p.style.append(fragment);
    }
  },
  "appended while disconnected, connected, then appended again": (p, list) => {
    p.style.remove();
    for (const rule of list) p.style.append(text(p, rule));
    p.document.head.append(p.style);
    p.style.append(text(p, ".b{color:orange}"));
  },
  "the media attribute changed half way": (p, list) => {
    const half = list.length >> 1;
    p.style.media = "(max-width: 1px)";
    for (const rule of list.slice(0, half)) p.style.append(text(p, rule));
    p.style.media = "all";
    for (const rule of list.slice(half)) p.style.append(text(p, rule));
  },
};

describe("update a style block — https://html.spec.whatwg.org/#update-a-style-block", () => {
  test.each(Object.entries(DELIVERIES))(
    "%s gives the sheet that the same text gives in one assignment (20 seeded sheets)",
    (_name, deliver) => {
      const pairs: Array<[delivered: unknown, atOnce: unknown]> = [];
      for (let seed = 1; seed <= 20; seed++) {
        const pick = random(seed);
        const delivered = page();
        deliver(delivered, rules(pick), pick);
        const atOnce = page();
        atOnce.style.media = delivered.style.media;
        // https://html.spec.whatwg.org/#child-text-content: the text nodes' data, comments left out.
        const textNodes = Array.from(delivered.style.childNodes).filter((n: any) => n.nodeType === 3);
        atOnce.style.textContent = textNodes.map((n: any) => n.data).join("");
        pairs.push([observe(delivered.window, delivered.style), observe(atOnce.window, atOnce.style)]);
      }
      expect(pairs.map(([delivered]) => delivered)).toEqual(pairs.map(([, atOnce]) => atOnce));
      // The sheets are not all empty: a delivery that produced no rules would compare equal too.
      expect(pairs.some(([delivered]) => (delivered as { rules: string[] }).rules.length > 2)).toBe(true);
    },
  );
});
