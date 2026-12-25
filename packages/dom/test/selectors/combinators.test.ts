/**
 * Right-to-left matching of complex selectors. A run of descendant combinators takes the nearest
 * matching ancestor for every compound but its last, instead of retrying higher ones.
 *
 * Specs:
 *   Selectors 4 §16 combinators — https://drafts.csswg.org/selectors-4/#combinators
 *   Selectors 4 §17 matching a selector — https://drafts.csswg.org/selectors-4/#match-a-selector-against-an-element
 *   Selectors 4 §4.5 :has() — https://drafts.csswg.org/selectors-4/#relational
 *   CSS Scoping §3.2 :host — https://drafts.csswg.org/css-scoping-1/#host-selector
 *
 * The randomized tests compare against `matchesNaively`, which tries every ancestor and sibling.
 */
import { describe, expect, test } from "vitest";
import { createWindow, type Document, type Element } from "@ctrl/dom";
import { compileSelectorList, matchesSelector } from "../../src/selectors/internal.ts";
import { $impl } from "../../src/keys.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEl = any;

interface Context {
  /** Every element of the tree under test. */
  all: AnyEl[];
  scope: AnyEl;
  /** The host above the top level of a shadow tree, or null in a document. */
  host: AnyEl;
}
interface Compound {
  text: string;
  test: (el: AnyEl, context: Context) => boolean;
}
/** Compounds left to right; `combinators[i]` joins compounds i and i + 1. */
interface Complex {
  compounds: Compound[];
  combinators: string[];
}

const COMBINATORS = [" ", " > ", " + ", " ~ "];

function* related(combinator: string, el: AnyEl, context: Context): Generator<AnyEl> {
  if (el === context.host) return;
  switch (combinator) {
    case " ":
      for (
        let p = el.parentElement ?? context.host;
        p !== null;
        p = p === context.host ? null : (p.parentElement ?? context.host)
      )
        yield p;
      return;
    case " > ":
      yield* [el.parentElement ?? context.host].filter((p) => p !== null);
      return;
    case " + ":
      yield* [el.previousElementSibling].filter((p) => p !== null);
      return;
    default:
      for (let p = el.previousElementSibling; p !== null; p = p.previousElementSibling) yield p;
  }
}

function matchesNaively(
  selector: Complex,
  el: AnyEl,
  context: Context,
  index = selector.compounds.length - 1,
  leftmost: (el: AnyEl) => boolean = () => true,
): boolean {
  if (!selector.compounds[index].test(el, context)) return false;
  if (index === 0) return leftmost(el);
  for (const candidate of related(selector.combinators[index - 1], el, context)) {
    if (matchesNaively(selector, candidate, context, index - 1, leftmost)) return true;
  }
  return false;
}

const textOf = (selector: Complex) =>
  selector.compounds.map((compound, i) => compound.text + (selector.combinators[i] ?? "")).join("");

/** mulberry32, so a failing seed reproduces. */
function randomInts(seed: number): (max: number) => number {
  let state = seed;
  return (max) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
}

type Random = ReturnType<typeof randomInts>;

function simple(text: string, test: (el: AnyEl, context: Context) => boolean): Compound {
  // The host is featureless: only :host matches it.
  return { text, test: (el, context) => el !== context.host && test(el, context) };
}

const SIMPLE: Compound[] = [
  ...["a", "b", "c"].map((name) => simple(`.${name}`, (el) => el.className === name)),
  ...["div", "span"].map((name) => simple(name, (el) => el.localName === name)),
  simple("*", () => true),
  simple(":first-child", (el) => el.previousElementSibling === null),
];
const SCOPE = simple(":scope", (el, context) => el === context.scope);
const HOST: Compound = { text: ":host", test: (el, context) => el === context.host };

function randomComplex(random: Random, length: number, compound: () => Compound): Complex {
  return {
    compounds: Array.from({ length }, compound),
    // Descendant combinators twice as often: they are what multiplies the candidates.
    combinators: Array.from({ length: length - 1 }, () => [" ", ...COMBINATORS][random(5)]),
  };
}

const simpleCompound = (random: Random) => () => SIMPLE[random(SIMPLE.length)];

/** Simple compounds, plus :is(), :where(), :not() and :has() around a complex selector. */
function nestingCompound(random: Random): () => Compound {
  const inner = simpleCompound(random);
  const makers: (() => Compound)[] = [
    inner,
    inner,
    inner,
    inner,
    () => SCOPE,
    () => {
      const list = [randomComplex(random, 1 + random(4), inner), randomComplex(random, 1 + random(4), inner)];
      const name = ["is", "where"][random(2)];
      return simple(`:${name}(${list.map(textOf).join(", ")})`, (el, context) =>
        list.some((item) => matchesNaively(item, el, context)),
      );
    },
    () => {
      const argument = randomComplex(random, 1 + random(4), inner);
      return simple(`:not(${textOf(argument)})`, (el, context) => !matchesNaively(argument, el, context));
    },
    () => {
      const argument = randomComplex(random, 1 + random(3), inner);
      const leading = COMBINATORS[random(4)];
      return simple(`:has(${leading}${textOf(argument)})`, (anchor, context) =>
        context.all.some((el) =>
          matchesNaively(argument, el, context, undefined, (leftmost) =>
            related(leading, leftmost, context).some((candidate) => candidate === anchor),
          ),
        ),
      );
    },
  ];
  return () => makers[random(makers.length)]();
}

/** 40 elements in tree order, favouring long ancestor chains with a few siblings, text and comments. */
function fillRandomTree(document: Document, root: AnyEl, random: Random): AnyEl[] {
  const path: AnyEl[] = [root];
  for (let i = 0; i < 40; i++) {
    const el = document.createElement(["div", "span"][random(2)]);
    el.id = `e${i}`;
    el.className = ["a", "b", "c"][random(3)];
    path.length -= Math.min(path.length - 1, [0, 0, 1, 1, 2, 4][random(6)]);
    path.at(-1).append(...[[], ["text"], [document.createComment("")]][random(3)], el);
    path.push(el);
  }
  return Array.from(root.querySelectorAll("*"));
}

const ids = (list: Iterable<AnyEl>) => Array.from(list, (el) => el.id);
const seeds = Array.from({ length: 8 }, (_, seed) => seed);

describe("random selectors against a matcher that tries every candidate — https://drafts.csswg.org/selectors-4/#match-a-selector-against-an-element", () => {
  const kinds = [
    { kind: "plain compounds", compound: simpleCompound },
    { kind: ":is(), :where(), :not(), :has() and :scope", compound: nestingCompound },
  ];
  const places = [
    {
      place: "a document",
      rootIn: (document: Document) => document.body!.appendChild(document.createElement("section")),
    },
    { place: "a detached tree", rootIn: (document: Document) => document.createElement("section") },
    { place: "a fragment", rootIn: (document: Document) => document.createDocumentFragment() },
  ];
  test.each(kinds.flatMap((kind) => places.flatMap((place) => seeds.map((seed) => ({ ...kind, ...place, seed })))))(
    "querySelectorAll, matches and closest in $place with $kind, seed $seed",
    ({ compound, rootIn, seed }) => {
      const random = randomInts(seed);
      const document = createWindow().document;
      const root: AnyEl = rootIn(document);
      const all = fillRandomTree(document, root, random);
      // Up to the topmost element: document.documentElement, the detached section or the fragment's children.
      const ancestors = [...related(" ", all[0], { all, scope: null, host: null })].reverse();
      const tree = [...ancestors, ...all];
      let matched = 0;
      for (let round = 0; round < 40; round++) {
        const selector = randomComplex(random, 2 + random(5), compound(random));
        const text = textOf(selector);
        const naive = (el: AnyEl, scope: AnyEl) => matchesNaively(selector, el, { all: tree, scope, host: null });
        const expected = ids(all.filter((el) => naive(el, root)));
        matched += expected.length;
        expect(ids(root.querySelectorAll(text)), text).toEqual(expected);
        expect(ids(all.filter((el) => el.matches(text))), text).toEqual(ids(all.filter((el) => naive(el, el))));
        const leaf = all[random(all.length)];
        const closest = [leaf, ...related(" ", leaf, { all, scope: leaf, host: null })].find((el) => naive(el, leaf));
        expect(leaf.closest(text), text).toBe(closest ?? null);
      }
      expect(matched).toBeGreaterThan(0);
    },
  );

  test.each(seeds)("style rules of a shadow tree reach its featureless host, seed %i", (seed) => {
    const random = randomInts(seed);
    const document = createWindow().document;
    const host = document.createElement("div");
    host.className = "a";
    document.body!.append(host);
    const all = fillRandomTree(document, host.attachShadow({ mode: "open" }), random);
    const inner = simpleCompound(random);
    let matched = 0;
    for (let round = 0; round < 60; round++) {
      const selector = randomComplex(random, 2 + random(4), inner);
      selector.compounds[random(2)] = HOST;
      const text = textOf(selector);
      const compiled = compileSelectorList(text)!.selectors[0];
      const expected = ids(all.filter((el) => matchesNaively(selector, el, { all, scope: null, host })));
      matched += expected.length;
      const actual = all.filter((el) =>
        matchesSelector(compiled, el[$impl], null, { shadowHost: (host as AnyEl)[$impl] }),
      );
      expect(ids(actual), text).toEqual(expected);
    }
    expect(matched).toBeGreaterThan(0);
  });
});

describe("combinators — https://drafts.csswg.org/selectors-4/#combinators", () => {
  test.each([
    // The last compound of a run still tries every ancestor.
    { selector: ".a > .b .c", html: '<i class="a"><i class="b"><i class="b"><i id="x" class="c">' },
    { selector: ".a > .b .c .d", html: '<i class="a"><i class="b"><i class="b"><i class="c"><i id="x" class="d">' },
    { selector: ".a ~ .b .c .d", html: '<i class="a"></i><i class="b"><i class="b"><i class="c"><i id="x" class="d">' },
    { selector: ".a + .b .c .d", html: '<i class="a"></i><i class="b"><i class="b"><i class="c"><i id="x" class="d">' },
    // Two runs: the nearest .c has no .b parent, a higher one does.
    {
      selector: ".a .b > .c .d .e",
      html: '<i class="a"><i class="b"><i class="c"><i class="c"><i class="d"><i id="x" class="e">',
    },
    { selector: ".a .b .b .c", html: '<i class="a"><i class="b"><i class="b"><i id="x" class="c">' },
    // The leftmost compound may be the topmost element.
    { selector: "html body .b .c", html: '<i class="b"><i id="x" class="c">' },
  ])("$selector finds the ancestors that match", ({ selector, html }) => {
    const document = createWindow().document;
    document.body!.innerHTML = html;
    const el = document.getElementById("x") as Element;
    expect(el.matches(selector)).toBe(true);
    expect(ids(document.querySelectorAll(selector))).toEqual(["x"]);
    expect(el.closest(selector)).toBe(el);
  });

  test("one ancestor does not count for two compounds of a run", () => {
    const document = createWindow().document;
    document.body!.innerHTML = '<i class="a"><i class="b"><i id="x" class="c">';
    expect(document.getElementById("x")!.matches(".a .b .b .c")).toBe(false);
    expect(document.getElementById("x")!.matches(".b .a .c")).toBe(false);
  });

  // Retrying higher ancestors for every `div` runs far past the test timeout.
  test.each([
    ".nope div div div div div div p",
    ".nope > div div div div div div div p",
    ".nope + div div div div div div div p",
    ".nope ~ div div div div div div div p",
    ":not(:not(.nope div div div div div div p))",
  ])("%s fails once per ancestor in a deep tree", (selector) => {
    const document = createWindow().document;
    document.body!.innerHTML = `${"<div></div><div>".repeat(60)}<p>`;
    const p = document.querySelector("p")!;
    expect(p.matches(selector)).toBe(false);
    expect(p.closest(selector)).toBeNull();
    expect(document.querySelectorAll(selector)).toHaveLength(0);
  });
});
