/**
 * The order of a tree's style sheets while <style> and <link> elements come and go.
 *
 * registerOwnerSheet (src/css/stylesheets.ts) places each new sheet among the ones it already has,
 * and extendIndex (src/css/cascade.ts) adds new sheets to an existing rule index. The result only
 * depends on the tree, so after every random edit the sheets are compared with the elements in tree
 * order, and the computed styles with a new window given the same markup.
 *
 * Specs:
 *   CSSOM §6.2.3 CSS style sheet collections — https://drafts.csswg.org/cssom/#css-style-sheet-collections
 *   CSS Cascade 5 §6.1 order of appearance — https://drafts.csswg.org/css-cascade-5/#cascade-order
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { createWindow } from "@ctrl/dom";

/* eslint-disable @typescript-eslint/no-explicit-any */

const SHELL = `<!doctype html><html><head></head><body><main><p class="a b">1</p><section></section></main><p class="b c" id="i">2</p><div id="host"></div></body></html>`;
const SHADOW = `<p class="a c">3</p><div><p class="b">4</p></div>`;
const SELECTORS = [".a", ".b", ".c", "p", "*", "#i", "main > .a", ".a, .c", "p::before", ":host"];
const DECLARATIONS = [
  "display:flex",
  "display:none",
  "visibility:hidden",
  "opacity:.5",
  "content:'x'",
  "color:red!important",
];
const PROPERTIES = ["color", "display", "visibility", "opacity"];

type Pick = (n: number) => number;

function random(seed: number): Pick {
  let s = seed >>> 0;
  return (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 9) % n;
}

function css(pick: Pick): string {
  const rule = () =>
    `${SELECTORS[pick(SELECTORS.length)]}{color:rgb(${pick(255)},${pick(255)},1);${DECLARATIONS[pick(DECLARATIONS.length)]}}`;
  const kinds = [
    rule,
    rule,
    rule,
    rule,
    () => `@media (min-width:1px){${rule()}}`,
    () => `@layer l${pick(3)}{${rule()}}`,
    () => `@container (min-width:1px){@layer l${pick(3)}{${rule()}}}`,
  ];
  return Array.from({ length: pick(4) }, () => kinds[pick(kinds.length)]()).join("");
}

function page(shell = SHELL, shadowHTML = SHADOW): { window: any; document: any; shadow: any } {
  const window: any = createWindow({ html: shell });
  onTestFinished(() => window.close());
  const shadow = window.document.getElementById("host").attachShadow({ mode: "open" });
  shadow.innerHTML = shadowHTML;
  return { window, document: window.document, shadow };
}
type Page = ReturnType<typeof page>;

function style({ document }: Page, text: string): any {
  const element = document.createElement("style");
  element.append(text);
  return element;
}

function link({ document }: Page): any {
  const element = document.createElement("link");
  element.rel = "stylesheet";
  element.href = "x.css";
  return element;
}

const owners = (root: any): any[] => [...root.querySelectorAll("style, link")];

/** Puts `node` anywhere in the head, the body or the shadow tree. */
function insert({ document, shadow }: Page, pick: Pick, node: any): void {
  const { head, body } = document;
  const parents = [head, head, body, body.querySelector("section"), shadow, shadow.querySelector("div")];
  const parent = parents[pick(parents.length)];
  const references = [null, ...parent.childNodes].filter((child) => child !== node);
  parent.insertBefore(node, references[pick(references.length)]);
}

const EDITS: Array<(page: Page, pick: Pick, owner: any) => void> = [
  (p, pick) => insert(p, pick, style(p, css(pick))),
  (p, pick) => insert(p, pick, style(p, css(pick))),
  (p, pick) => insert(p, pick, style(p, css(pick))),
  (p, pick) => insert(p, pick, link(p)),
  (p, pick) => {
    const fragment = p.document.createDocumentFragment();
    fragment.append(style(p, css(pick)), link(p), style(p, css(pick)));
    insert(p, pick, fragment);
  },
  (p, pick, owner) => insert(p, pick, owner),
  (_p, _pick, owner) => owner.remove(),
  (_p, pick, owner) => (owner.textContent = css(pick)),
  (_p, pick, owner) => owner.append(css(pick)),
  (p) => p.document.body.prepend(p.document.querySelector("main")),
  (p) => p.document.body.append(p.document.querySelector("main")),
];

function edit(p: Page, pick: Pick): void {
  const all = [...owners(p.document), ...owners(p.shadow)];
  EDITS[pick(EDITS.length)](p, pick, all[pick(all.length)]);
}

function start(seed: number): [page: Page, pick: Pick] {
  const p = page();
  const pick = random(seed);
  for (let i = 0; i < 8; i++) insert(p, pick, style(p, css(pick)));
  return [p, pick];
}

function computed({ window, document, shadow }: Page): string[] {
  const elements: any[] = [...document.querySelectorAll("p, div"), ...shadow.querySelectorAll("p, div")];
  return elements.flatMap((element) =>
    [null, "::before"].map((pseudo) => {
      const values = window.getComputedStyle(element, pseudo);
      return PROPERTIES.map((p) => values.getPropertyValue(p)).join("|");
    }),
  );
}

const color = ({ window, document }: Page) => window.getComputedStyle(document.getElementById("i")).color;

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);

describe("CSS style sheet collections — https://drafts.csswg.org/cssom/#css-style-sheet-collections", () => {
  test.each(SEEDS)("styleSheets lists the owner elements in tree order after each edit (seed %i)", (seed) => {
    const [p, pick] = start(seed);
    for (let step = 0; step < 80; step++) {
      edit(p, pick);
      for (const root of [p.document, p.shadow]) {
        const elements = owners(root);
        // Positions, because toEqual() takes two elements with the same markup for equal.
        const positions = Array.from(root.styleSheets, (sheet: any) => elements.indexOf(sheet.ownerNode));
        expect(positions).toEqual([...elements.keys()]);
      }
    }
  });
});

describe("order of appearance — https://drafts.csswg.org/css-cascade-5/#cascade-order", () => {
  test.each(SEEDS)("computed styles match a new window with the same markup after each edit (seed %i)", (seed) => {
    const [p, pick] = start(seed);
    for (let step = 0; step < 40; step++) {
      edit(p, pick);
      const fresh = page(`<!doctype html>${p.document.documentElement.outerHTML}`, p.shadow.innerHTML);
      expect(computed(p)).toEqual(computed(fresh));
    }
  });

  test("more sheets than fit between two indexed ones, each inserted before the last sheet and read", () => {
    const p = page();
    const { head } = p.document;
    head.append(style(p, "p{color:rgb(1,1,1)}"), style(p, ".c{color:rgb(2,2,2)}"));
    expect(color(p)).toBe("rgb(2, 2, 2)");
    const seen: string[] = [];
    for (let i = 0; i < 1100; i++) {
      head.insertBefore(style(p, `.b{color:rgb(3,${i >> 8},${i & 255})}`), head.lastChild);
      seen.push(color(p));
    }
    expect(new Set(seen)).toEqual(new Set(["rgb(2, 2, 2)"]));
    head.lastChild.remove();
    expect(color(p)).toBe("rgb(3, 4, 75)");
  });

  test("sheets inserted first one after another keep their reverse order", () => {
    const p = page();
    const { head } = p.document;
    head.append(style(p, "p{color:rgb(1,1,1)}"));
    const seen = [color(p)];
    for (let i = 0; i < 5; i++) {
      head.prepend(style(p, `p{color:rgb(9,9,${i})} #i{opacity:.${i + 1}}`));
      seen.push(color(p));
    }
    expect(new Set(seen)).toEqual(new Set(["rgb(1, 1, 1)"]));
    expect(p.window.getComputedStyle(p.document.getElementById("i")).opacity).toBe("0.1");
  });

  // https://drafts.csswg.org/css-cascade-5/#layer-ordering: "sorted by the order in which they first are declared"
  test.each(["append", "prepend"])("%s() of a sheet with a layer inside @container after a read", (method) => {
    const p = page();
    p.document.head.append(style(p, "p{color:rgb(1,1,1)}"));
    expect(color(p)).toBe("rgb(1, 1, 1)");
    p.document.head[method](style(p, "@container (min-width:1px){@layer z{.b{color:rgb(2,2,2)}}}"));
    expect(color(p)).toBe("rgb(1, 1, 1)");
  });

  test("a sheet inserted first can declare a layer inside @container before the others", () => {
    const p = page();
    p.document.head.append(style(p, "@layer x{#i{color:rgb(1,1,1)}} @layer y{#i{color:rgb(2,2,2)}}"));
    expect(color(p)).toBe("rgb(2, 2, 2)");
    p.document.head.prepend(style(p, "@container (min-width:1px){@layer y{p{opacity:.5}}}"));
    expect(color(p)).toBe("rgb(1, 1, 1)");
  });

  test("sheets inserted before, between and after indexed ones before one read", () => {
    const p = page();
    const { head } = p.document;
    head.append(style(p, ".b{color:rgb(1,1,1)}"), style(p, ".b{opacity:.1}"));
    expect(color(p)).toBe("rgb(1, 1, 1)");
    head.prepend(style(p, ".b{color:rgb(2,2,2);visibility:hidden}"));
    head.insertBefore(style(p, ".b{color:rgb(3,3,3);opacity:.3}"), head.lastChild);
    head.append(style(p, ".b{visibility:visible}"));
    const { color: c, opacity, visibility } = p.window.getComputedStyle(p.document.getElementById("i"));
    expect([c, opacity, visibility]).toEqual(["rgb(3, 3, 3)", "0.1", "visible"]);
  });
});
