/**
 * A tree's rule index as its style sheets come, go and change.
 *
 * Removing a <style> takes its rules out of the index (RuleIndex.removeSheet in src/css/cascade.ts)
 * and extendIndex adds new ones, so an index can have a long history. It must equal the index built
 * from the current sheets alone: after each random edit both are compared, field by field and by
 * the computed styles they give.
 *
 * Specs:
 *   CSSOM §6.2.3 CSS style sheet collections — https://drafts.csswg.org/cssom/#css-style-sheet-collections
 *   CSS Cascade 5 §6.1 cascade sorting order — https://drafts.csswg.org/css-cascade-5/#cascade-sort
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { createWindow } from "@ctrl/dom";
import { Bucket, RuleBuckets, ruleIndexFor, type IndexedRule, type RuleIndex } from "../../src/css/cascade.ts";
import { existingDocCSS, rootStylesFor, type RootStyles } from "../../src/css/stylesheets.ts";
import { $impl, $styleVersion } from "../../src/keys.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */

const BODY = `<main class="a b" id="x"><p class="b c" data-d="1">1</p><p class="c D">2</p><div id="host" class="d"></div></main>`;
const SHADOW = `<p class="a" id="x">3</p><div class="b c" aria-busy="true"><p class="d">4</p></div>`;
const SELECTORS = [
  ".a",
  ".b",
  ".c",
  ".d",
  ".b.c",
  "p",
  "*",
  "#x",
  ".a .c",
  "main > .b",
  "p:hover",
  ".c:not(:hover)",
  "[data-d]",
  '.b[aria-busy="true"]',
  ".b, .c",
  "p::before",
  ".b::after",
  ":host",
  ":is(.a, .d)",
];
const DECLARATIONS = [
  "display:none",
  "display:flex",
  "visibility:hidden",
  "visibility:visible",
  "pointer-events:none",
  "opacity:.5",
  "opacity:.2",
  "overflow:hidden",
  "margin-left:1px",
  "direction:rtl",
  "content:'x'",
  "--v:1",
];
const PROPERTIES = [
  "color",
  "display",
  "visibility",
  "pointer-events",
  "opacity",
  "overflow",
  "margin-left",
  "direction",
  "--v",
];

type Random = (n: number) => number;
type Scope = { window: any; document: any; root: any };

function random(seed: number): Random {
  let s = seed >>> 0;
  return (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 9) % n;
}

const one = <T>(pick: Random, list: readonly T[]): T => list[pick(list.length)];

function rule(pick: Random): string {
  const important = one(pick, ["", "", "", "!important"]);
  return `${one(pick, SELECTORS)}{color:rgb(${pick(255)},${pick(255)},1);${one(pick, DECLARATIONS)}${important}}`;
}

function css(pick: Random): string {
  const kinds = [
    () => `@media (min-width:1px){${rule(pick)}}`,
    () => `@media (max-width:1px){${rule(pick)}}`,
    () => `@layer l${pick(3)}{${rule(pick)}}`,
    () => `@container (min-width:1px){@layer l${pick(3)}{${rule(pick)}}}`,
    () => `@layer l${pick(3)},l${pick(3)};`,
    () => `.a{color:rgb(1,1,${pick(255)});& .c{opacity:.${pick(9)}}}`,
  ];
  return Array.from({ length: 1 + pick(4) }, () => one(pick, [...Array(20).fill(() => rule(pick)), ...kinds])()).join(
    "",
  );
}

function page(doctype = "<!doctype html>"): { document: Scope; shadow: Scope } {
  const window: any = createWindow({ html: `${doctype}<html><head></head><body>${BODY}</body></html>` });
  onTestFinished(() => window.close());
  const { document } = window;
  const shadow = document.getElementById("host").attachShadow({ mode: "open" });
  shadow.innerHTML = SHADOW;
  return { document: { window, document, root: document }, shadow: { window, document, root: shadow } };
}

function style({ document }: Scope, text: string): any {
  const element = document.createElement("style");
  element.append(text);
  return element;
}

const place = ({ root, document }: Scope): any => (root === document ? document.head : root);
const styles = ({ root }: Scope): any[] => [...root.querySelectorAll("style")];

const EDITS: Array<(scope: Scope, pick: Random, owner: any) => void> = [
  (s, pick) => place(s).append(style(s, css(pick))),
  (s, pick) => place(s).append(style(s, css(pick)), style(s, css(pick))),
  (s, pick) => place(s).prepend(style(s, css(pick))),
  (s, pick, owner) => owner.before(style(s, css(pick))),
  (s, pick, owner) => owner.before(style(s, css(pick)), style(s, css(pick))),
  (_s, _pick, owner) => owner.remove(),
  (_s, _pick, owner) => owner.remove(),
  (_s, _pick, owner) => owner.remove(),
  (s, _pick, owner) => place(s).append(owner),
  (s, pick, owner) => one(pick, styles(s)).before(owner),
  (_s, pick, owner) => (owner.textContent = css(pick)),
  (_s, pick, owner) => owner.append(css(pick)),
  (_s, pick, { sheet }) => sheet.insertRule(rule(pick), sheet.cssRules.length),
  (_s, pick, { sheet }) => sheet.insertRule(rule(pick), 0),
  (_s, _pick, { sheet }) => sheet.cssRules.length > 0 && sheet.deleteRule(0),
  (_s, _pick, { sheet }) => (sheet.disabled = !sheet.disabled),
  ({ root, window }, pick) => {
    const sheet = new window.CSSStyleSheet();
    sheet.replaceSync(css(pick));
    root.adoptedStyleSheets = one(pick, [[], [sheet], [sheet, ...root.adoptedStyleSheets]]);
  },
  (_s, pick, owner) => owner.setAttribute("media", one(pick, ["print", "(min-width:2px)", ""])),
];

/** Edits a sheet or two of one tree. A tree that ran out of sheets gets more. */
function edit(scope: Scope, pick: Random): void {
  while (styles(scope).length < 3) place(scope).append(style(scope, css(pick)));
  one(pick, EDITS)(scope, pick, one(pick, styles(scope)));
}

const stylesOf = ({ root }: Scope): RootStyles => rootStylesFor(root[$impl], true)!;

/** Everything a rule index says, without the numbers that only have to be in order. */
function describeIndex({ owners, adopted }: RootStyles, index: RuleIndex): unknown {
  const rules = index.sheets
    .flatMap(({ added }) => added.rules)
    .toSorted((a, b) => a.sheetIndex - b.sheetIndex || a.order - b.order);
  const label = new Map(rules.map((r, i) => [r, `${i} ${r.sel.text} layer ${r.layer}`]));
  const bucket = ({ rules, hashed }: Pick<Bucket, "rules" | "hashed">) => [
    rules.map((r) => label.get(r)!).toSorted(),
    hashed,
  ];
  // A bucket left with one rule and a rule stored without a bucket are the same to every reader.
  const entries = (map: Map<string, IndexedRule | Bucket>) =>
    [...map]
      .map(([key, entry]) => [
        key,
        ...bucket(entry instanceof Bucket ? entry : { rules: [entry], hashed: Number(entry.h0 >= 0) }),
      ])
      .toSorted();
  // By instance, so that a group of buckets added to RuleIndex is compared too.
  const groups = Object.entries(index)
    .filter((entry): entry is [string, RuleBuckets] => entry[1] instanceof RuleBuckets && entry[1].size !== 0)
    .map(([name, { ids, classes, tags, universal, size, volatile }]) => ({
      name,
      size,
      volatile,
      keyed: [ids, classes, tags].map(entries),
      universal: bucket(universal),
    }));
  return {
    rules: [...label.values()],
    sheets: index.sheets.map(({ sheet, applied }) => [[...owners, ...adopted].indexOf(sheet), applied]),
    groups,
    hotProps: index.hotProps,
    attributeNames: [...(index.attributeNames ?? [])].toSorted(),
  };
}

function computed({ window, root }: Scope): string[] {
  return [...root.querySelectorAll("main, p, div")].flatMap((element: any) =>
    [null, "::before", "::after"].map((pseudo) => {
      const values = window.getComputedStyle(element, pseudo);
      return PROPERTIES.map((p) => values.getPropertyValue(p)).join("|");
    }),
  );
}

/** What a tree's index says and gives, from the index it has and from one built afresh. */
function compare(scope: Scope): { updated: unknown[]; rebuilt: unknown[] } {
  const { document } = scope;
  const rs = stylesOf(scope);
  const read = () => {
    // Drops the computed styles kept per element.
    document[$styleVersion]++;
    ruleIndexFor(rs, document);
    return [describeIndex(rs, rs.index!), computed(scope)];
  };
  const updated = read();
  const { index } = rs;
  rs.index = null;
  const rebuilt = read();
  rs.discardIndex();
  rs.index = index;
  return { updated, rebuilt };
}

const color = ({ window, root }: Scope) => window.getComputedStyle(root.querySelector("p")).color;
const indexOf = (scope: Scope) => stylesOf(scope).index;

/** A document whose index holds a sheet large enough that updating it is worthwhile. */
function indexed(): Scope {
  const { document: scope } = page();
  place(scope).append(style(scope, "p{color:rgb(9,9,9)}" + ".a .b{margin-left:1px}".repeat(20)));
  expect(color(scope)).toBe("rgb(9, 9, 9)");
  return scope;
}

describe("a rule index equals one built from the current sheets — https://drafts.csswg.org/cssom/#css-style-sheet-collections", () => {
  test.each([
    ["document", "<!doctype html>", 1],
    ["document", "<!doctype html>", 2],
    ["document", "<!doctype html>", 3],
    ["document", "<!doctype html>", 4],
    ["document", "", 5],
    ["shadow", "<!doctype html>", 6],
    ["shadow", "<!doctype html>", 7],
  ] as const)("after each edit of the %s (doctype %j, seed %i)", (name, doctype, seed) => {
    const scopes = page(doctype);
    const scope = scopes[name];
    const pick = random(seed);
    // Both trees have sheets, so that attribute names used by the other one are in play.
    for (const s of Object.values(scopes)) for (let i = 0; i < 12; i++) place(s).append(style(s, css(pick)));
    for (let step = 0; step < 150; step++) {
      // Several edits between two reads now and then.
      for (let i = 1 + (pick(4) >> 1); i > 0; i--) edit(scope, pick);
      const { updated, rebuilt } = compare(scope);
      expect(updated, `step ${step}`).toEqual(rebuilt);
    }
  });
});

describe("removing a sheet — https://drafts.csswg.org/cssom/#remove-a-css-style-sheet", () => {
  test("keeps the index, without the sheet's rules, properties and attribute names", () => {
    const scope = indexed();
    const index = indexOf(scope);
    for (let i = 0; i < 8; i++) {
      const lock = style(scope, "p[data-d]{color:rgb(1,1,1)!important;overflow:hidden}");
      place(scope).append(lock);
      expect(color(scope)).toBe("rgb(1, 1, 1)");
      expect([...index!.attributeNames!]).toEqual(["data-d"]);
      lock.remove();
      expect(color(scope)).toBe("rgb(9, 9, 9)");
      expect(index!.attributeNames!.size).toBe(0);
    }
    expect(indexOf(scope)).toBe(index);
    const { updated, rebuilt } = compare(scope);
    expect(updated).toEqual(rebuilt);
  });

  test("keeps an attribute name that another sheet uses", () => {
    const scope = indexed();
    const { document, root } = scope;
    const rule = "[data-d='2']{color:rgb(2,2,2)}";
    const first = style(scope, `p${rule}`);
    place(scope).append(first, style(scope, `.b${rule}`));
    expect(color(scope)).toBe("rgb(9, 9, 9)");
    first.remove();
    expect(color(scope)).toBe("rgb(9, 9, 9)");
    root.querySelector("p").setAttribute("data-d", "2");
    expect(color(scope)).toBe("rgb(2, 2, 2)");
    expect(document.styleSheets).toHaveLength(2);
  });

  test("the document forgets an attribute name that only a shadow tree's removed sheet used", () => {
    const { shadow } = page();
    const [used, removed] = ["[data-used]{opacity:.5}p{color:rgb(1,1,1)}", "[data-gone]{opacity:.1}"].map((text) =>
      style(shadow, text),
    );
    shadow.root.append(used, removed);
    const names = () => [...existingDocCSS(shadow.document)!.shadowAttributeUses!.counts];
    expect(color(shadow)).toBe("rgb(1, 1, 1)");
    expect(names()).toEqual([
      ["data-used", 1],
      ["data-gone", 1],
    ]);
    removed.remove();
    expect(color(shadow)).toBe("rgb(1, 1, 1)");
    expect(names()).toEqual([["data-used", 1]]);
  });

  test("a sheet that named a layer first takes its place in the layer order along", () => {
    const scope = indexed();
    const order = style(scope, "@layer y, x;");
    place(scope).append(order, style(scope, "@layer x{p.b{opacity:.1}} @layer y{p.b{opacity:.2}}"));
    const opacity = () => scope.window.getComputedStyle(scope.root.querySelector("p")).opacity;
    expect(opacity()).toBe("0.1");
    order.remove();
    expect(opacity()).toBe("0.2");
  });

  test("a sheet removed after its rules were replaced leaves none of the old ones", () => {
    const scope = indexed();
    const element = style(scope, "@layer z{p{opacity:.1}} p{color:rgb(1,1,1)}");
    place(scope).append(element);
    expect(color(scope)).toBe("rgb(1, 1, 1)");
    element.sheet.deleteRule(1);
    element.sheet.insertRule("p{color:rgb(2,2,2)}", 0);
    element.remove();
    expect(color(scope)).toBe("rgb(9, 9, 9)");
    const { updated, rebuilt } = compare(scope);
    expect(updated).toEqual(rebuilt);
  });

  // https://drafts.csswg.org/selectors-4/#class-html
  test("in quirks mode a class selector in another case is found and removed", () => {
    const { document: scope } = page("");
    const removed = style(scope, ".B{color:rgb(1,1,1)}");
    place(scope).append(style(scope, ".C{color:rgb(9,9,9)}".repeat(3)), removed);
    expect(color(scope)).toBe("rgb(1, 1, 1)");
    const index = indexOf(scope);
    removed.remove();
    expect(color(scope)).toBe("rgb(9, 9, 9)");
    expect(indexOf(scope)).toBe(index);
  });

  test("many sheets removed between two reads drop the index instead", () => {
    const scope = indexed();
    const all = Array.from({ length: 12 }, (_, i) => style(scope, `p{color:rgb(1,1,${i})}`));
    place(scope).append(...all);
    expect(color(scope)).toBe("rgb(1, 1, 11)");
    for (const element of all.slice(3)) element.remove();
    expect(indexOf(scope)).toBeNull();
    expect(color(scope)).toBe("rgb(1, 1, 2)");
  });

  test("removed and put back before a read", () => {
    const scope = indexed();
    const [first, second] = ["p{color:rgb(1,1,1)}", "p{color:rgb(2,2,2)}"].map((text) => style(scope, text));
    place(scope).append(first, second);
    expect(color(scope)).toBe("rgb(2, 2, 2)");
    second.after(first);
    expect(color(scope)).toBe("rgb(1, 1, 1)");
  });
});

describe("inserting a sheet before others — https://drafts.csswg.org/cssom/#add-a-css-style-sheet", () => {
  test("keeps the index and puts the sheet's rules between its neighbours'", () => {
    const scope = indexed();
    const index = indexOf(scope);
    const last = style(scope, ".b{color:rgb(1,1,1)}");
    place(scope).append(last);
    expect(color(scope)).toBe("rgb(1, 1, 1)");
    for (let i = 0; i < 3; i++) {
      last.before(style(scope, `.b{color:rgb(2,2,${i});opacity:.${i + 1}}`));
      expect(color(scope)).toBe("rgb(1, 1, 1)");
      expect(scope.window.getComputedStyle(scope.root.querySelector("p")).opacity).toBe(`0.${i + 1}`);
    }
    last.remove();
    expect(color(scope)).toBe("rgb(2, 2, 2)");
    expect(indexOf(scope)).toBe(index);
  });

  test("before, between and after indexed sheets, with rules appended to one, before a read", () => {
    const scope = indexed();
    const [first, second] = [".b{color:rgb(1,1,1)}", ".b{opacity:.1}"].map((text) => style(scope, text));
    place(scope).append(first, second);
    expect(color(scope)).toBe("rgb(1, 1, 1)");
    const index = indexOf(scope);
    place(scope).prepend(style(scope, ".b{color:rgb(2,2,2);visibility:hidden}"));
    second.before(style(scope, ".b{color:rgb(3,3,3);opacity:.3}"));
    second.append(".b{color:rgb(4,4,4)}");
    place(scope).append(style(scope, ".b{visibility:visible}"));
    const { color: c, opacity, visibility } = scope.window.getComputedStyle(scope.root.querySelector("p"));
    expect([c, opacity, visibility]).toEqual(["rgb(4, 4, 4)", "0.1", "visible"]);
    expect(indexOf(scope)).toBe(index);
  });

  // Layers rank by first appearance: https://drafts.csswg.org/css-cascade-5/#layer-ordering
  test.each([
    ["@layer y;", "0.1"],
    ["@media (min-width:1px){@layer y;}", "0.1"],
    ["@container (min-width:1px){@layer y{i{opacity:1}}}", "0.1"],
    ["@container (min-width:1px){i{opacity:1}}", "0.2"],
  ])("%s before a sheet with layers x and y", (text, expected) => {
    const scope = indexed();
    const layered = style(scope, "@layer x{p.b{opacity:.1}} @layer y{p.b{opacity:.2}}");
    place(scope).append(layered);
    const opacity = () => scope.window.getComputedStyle(scope.root.querySelector("p")).opacity;
    expect(opacity()).toBe("0.2");
    layered.before(style(scope, text));
    expect(opacity()).toBe(expected);
  });

  test("a layer named inside an appended @container ranks above the earlier ones", () => {
    const scope = indexed();
    place(scope).append(style(scope, "@layer x{p.b{opacity:.1}} @layer y{p.b{opacity:.2}}"));
    const opacity = () => scope.window.getComputedStyle(scope.root.querySelector("p")).opacity;
    expect(opacity()).toBe("0.2");
    place(scope).append(style(scope, "@container (min-width:1px){@layer z{p.b{opacity:.3}}}"));
    expect(opacity()).toBe("0.3");
  });
});
