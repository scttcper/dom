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

function exampleTree() {
  const root = document.createElement("main");
  root.innerHTML = `<section id="a" data-b="&amp;"><!-- skip --><button>日本語 😀 &lt; &amp;</button>
    <span><br><input disabled></span><script>ignored</script><style>p{color:red}</style></section>
    <svg><linearGradient /></svg><template><i>content</i></template>`;
  root.style.color = "red";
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
  test.each(Object.entries(OPTIONS))("%s", (_name, options) => {
    const root = exampleTree();
    for (const cap of capsFor(root, options)) {
      expect(prettyDOM(root, cap, options), `maxLength ${cap}`).toBe(stock.prettyDOM(root, cap, options));
    }
  });

  test("format compact", () => {
    const root = exampleTree();
    const compact = { format: "compact", highlight: true };
    const whole = prettyDOM(root, Infinity, compact);
    for (let cap = 1; cap < whole.length; cap += 7) {
      expect(prettyDOM(root, cap, compact), `maxLength ${cap}`).toBe(`${whole.slice(0, cap)}...`);
    }
    expect(prettyDOM(root, whole.length, compact)).toBe(whole);
  });

  test.each([undefined, "300", "1e2", "0x40", "nonsense", "-20"])("DEBUG_PRINT_LIMIT=%s", (limit) => {
    vi.stubEnv("DEBUG_PRINT_LIMIT", limit);
    for (let i = 0; i < 40; i++) document.body.append(exampleTree());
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

test("a capped print does not truncate nested outerHTML reads", () => {
  const template = document.createElement("template");
  const content = template.content;
  const other = document.createElement("div");
  other.innerHTML = "<p>text</p>".repeat(20);
  const full = other.outerHTML;
  let nested = "";
  Object.defineProperty(template, "content", {
    get() {
      nested = other.outerHTML;
      return content;
    },
  });
  prettyDOM(template, 20);
  expect(nested).toBe(full);
});
