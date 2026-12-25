/**
 * prettyDOM stops formatting and measuring once it reaches `maxLength`. What it prints must stay
 * what stock @testing-library/dom prints for the same nodes, which formats the whole tree, compares
 * the length of its outerHTML (not of the formatted text) with `maxLength`, and slices:
 * https://github.com/testing-library/dom-testing-library/blob/main/src/pretty-dom.js
 */
import * as stock from "@testing-library/dom";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prettyDOM } from "../../../src/testing-library/pretty-dom.ts";

const SVG = "http://www.w3.org/2000/svg";
const TAGS = ["div", "p", "span", "button", "br", "input", "script", "style", "template", "my-element"];
const TEXTS = ["", " ", "\n  ", "text", '<a & "b"> \\ \u00a0', "日本語 😀", "x".repeat(60)];
const ATTRIBUTES = ["class", "id", "data-b", "aria-label", "is", "title"];

// Named like a built-in: the DOMElement plugin tells elements by their constructor's name.
class HTMLCappedPrintElement extends HTMLButtonElement {}
customElements.define("capped-print-button", HTMLCappedPrintElement, { extends: "button" });

type Random = (below: number) => number;

/** mulberry32 */
function random(seed: number): Random {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

function randomElement(next: Random): any {
  const kind = next(14);
  if (kind === 0) return document.createElementNS(SVG, "linearGradient");
  // Serialized with an `is` attribute that `attributes` does not have.
  if (kind === 1) return document.createElement("button", { is: "capped-print-button" });
  const el = document.createElement(TAGS[next(TAGS.length)]);
  // Written through the declaration: the attribute's text is only made when read.
  if (kind === 2) el.style.color = "red";
  if (kind === 3 && el.localName === "div") el.attachShadow({ mode: "open" }).innerHTML = "<b>shadow</b>";
  return el;
}

function fill(parent: any, next: Random, depth: number): void {
  for (let i = next(6); i > 0; i--) {
    const kind = next(8);
    if (kind === 0) parent.append(document.createComment(TEXTS[next(TEXTS.length)]));
    else if (kind < 4) parent.append(document.createTextNode(TEXTS[next(TEXTS.length)]));
    else {
      const el = randomElement(next);
      for (let a = next(4); a > 0; a--) {
        el.setAttribute(ATTRIBUTES[next(ATTRIBUTES.length)], TEXTS[next(TEXTS.length)]);
      }
      parent.append(el);
      if (depth > 0) fill(el.localName === "template" ? el.content : el, next, depth - 1);
    }
  }
}

function randomTree(seed: number): any {
  const next = random(seed);
  const root = document.createElement("main");
  fill(root, next, 5);
  return root;
}

/** Every small cap, then caps around the two lengths that decide where and whether to cut. */
function capsFor(root: any, options: Record<string, unknown>): number[] {
  const caps = [0, -1, -7, 0.5, 10.5, Number.NaN, Infinity, -Infinity];
  for (let cap = 1; cap < 40; cap++) caps.push(cap);
  const html = root.outerHTML.length;
  const printed = (stock.prettyDOM(root, Infinity, options) as string).length;
  for (const length of [html, printed]) {
    for (let cap = length - 3; cap <= length + 3; cap++) caps.push(cap);
    for (let i = 1; i < 12; i++) caps.push(Math.floor((length * i) / 12));
  }
  return caps;
}

const OPTIONS: Record<string, Record<string, unknown>> = {
  highlight: { highlight: true },
  plain: { highlight: false },
  min: { highlight: false, min: true },
  "min, highlight": { highlight: true, min: true },
  "indent 0": { highlight: false, indent: 0 },
  "indent 5": { highlight: true, indent: 5 },
  "maxDepth 2": { highlight: true, maxDepth: 2 },
  "escapeString, printBasicPrototype": { highlight: false, escapeString: false, printBasicPrototype: false },
  theme: { highlight: true, theme: { tag: "red", content: "bgBlueBright" } },
  "filterNode, all": { highlight: true, filterNode: () => true },
  "filterNode, no text": { highlight: false, filterNode: (node: Node) => node.nodeType !== 3 },
};

beforeEach(() => {
  vi.stubEnv("DEBUG_PRINT_LIMIT", undefined);
  vi.stubEnv("CTRL_DOM_DEBUG", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  document.body.replaceChildren();
});

describe("a cut print is the start of the whole print", () => {
  describe.each(Object.entries(OPTIONS))("%s", (_name, options) => {
    test.each(Array.from({ length: 12 }, (_, seed) => seed))("random tree %i", (seed) => {
      const root = randomTree(seed);
      for (const cap of capsFor(root, options)) {
        expect(prettyDOM(root, cap, options), `maxLength ${cap}`).toBe(stock.prettyDOM(root, cap, options));
      }
    });
  });

  test.each(Array.from({ length: 12 }, (_, seed) => seed))("format compact, random tree %i", (seed) => {
    const root = randomTree(seed);
    const compact = { format: "compact", highlight: true };
    const whole = prettyDOM(root, Infinity, compact);
    for (let cap = 1; cap < whole.length; cap += 7) {
      expect(prettyDOM(root, cap, compact), `maxLength ${cap}`).toBe(`${whole.slice(0, cap)}...`);
    }
    expect(prettyDOM(root, whole.length, compact)).toBe(whole);
  });

  test.each([undefined, "300", "1e2", "0x40", "nonsense", "-20"])("DEBUG_PRINT_LIMIT=%s", (limit) => {
    vi.stubEnv("DEBUG_PRINT_LIMIT", limit);
    for (let i = 0; i < 200; i++) document.body.append(randomTree(i % 25));
    expect(prettyDOM()).toBe(stock.prettyDOM());
    expect(prettyDOM(document)).toBe(stock.prettyDOM(document));
  });

  test("an XML document's elements are measured as XML", () => {
    const xml = new DOMParser().parseFromString("<a><b x='1'/><c>t &amp; u</c><b/></a>", "text/xml");
    const root = xml.documentElement as any;
    for (const cap of capsFor(root, { highlight: false })) {
      expect(prettyDOM(root, cap), `maxLength ${cap}`).toBe(stock.prettyDOM(root, cap));
    }
  });

  test("another DOM's nodes", () => {
    const { window } = new JSDOM(`<main>${'<p title="&amp;">a &lt; b</p><!-- c -->'.repeat(5)}</main>`);
    const root = window.document.querySelector("main") as any;
    for (const cap of capsFor(root, {})) {
      expect(prettyDOM(root, cap), `maxLength ${cap}`).toBe(stock.prettyDOM(root, cap));
    }
    window.close();
  });

  test("the length compared is the one after filterNode ran", () => {
    const make = () => {
      const root = document.createElement("div");
      root.innerHTML = `<p class="${"x".repeat(100)}">a</p>`.repeat(3);
      return root;
    };
    const filterNode = (node: any) => {
      node.removeAttribute?.("class");
      return true;
    };
    expect(prettyDOM(make(), 100, { filterNode })).toBe(stock.prettyDOM(make(), 100, { filterNode }));
  });
});

describe("work past the cut", () => {
  function reads(cap: number, options: Record<string, unknown>): { printed: number; measured: number } {
    const root = document.createElement("div");
    root.innerHTML = "<p>text</p>".repeat(50);
    const last = document.createElement("template") as any;
    const content = last.content;
    const seen = { printed: 0, measured: 0 };
    // The printer reads tagName and the serializer a template's content.
    Object.defineProperty(last, "tagName", { get: () => (seen.printed++, "TEMPLATE") });
    Object.defineProperty(last, "content", { get: () => (seen.measured++, content) });
    root.append(last);
    prettyDOM(root, cap, options);
    return seen;
  }

  test("the last node is neither printed nor measured when the cut is before it", () => {
    expect(reads(200, {})).toEqual({ printed: 0, measured: 0 });
  });

  test("format compact does not print it either", () => {
    expect(reads(200, { format: "compact" })).toEqual({ printed: 0, measured: 0 });
  });

  test("the last node is printed and measured once when nothing is cut", () => {
    expect(reads(7000, {})).toEqual({ printed: 1, measured: 1 });
  });
});
