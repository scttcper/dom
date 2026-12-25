/**
 * Differential tests of label associations in trees whose ids repeat, as when list rows reuse a
 * hard-coded id and `for`. A `for` label names the first element in its tree with that id, or
 * nothing when that element is not labelable, so the later controls lose their label.
 *
 * Random trees take the same edits in both DOMs. After each edit `labels`, `control`, ByLabelText
 * on the container and on each subtree, and the names ByRole matches have to agree.
 *
 * Spec of record: stock @testing-library/dom@10.4.2 on jsdom.
 *   labeled control — https://html.spec.whatwg.org/#labeled-control
 *   labels — https://html.spec.whatwg.org/#dom-lfe-labels
 *   ByLabelText — https://github.com/testing-library/dom-testing-library/blob/main/src/queries/label-text.ts
 */
import { describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import * as stock from "@testing-library/dom";
import * as ours from "../../../src/testing-library/index.ts";

type Lib = typeof stock;

function mulberry32(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) | 0;
  };
}

const TAGS = ["label", "label", "input", "input", "div", "div", "textarea", "p"];
const IDS = ["name", "name", "email", ""];
const TYPES = ["text", "hidden", "checkbox"];
const TEXTS = ["Name", "Email", "City"];

const describeAll = (nodes: Iterable<any>) => Array.from(nodes, (node) => node.dataset.n);

function appendRandom(container: any, random: (n: number) => number, n: number): void {
  const el = container.ownerDocument.createElement(TAGS[random(TAGS.length)]);
  el.dataset.n = `${n}`;
  if (random(2) === 0) el.id = IDS[random(IDS.length)];
  if (el.localName === "label") {
    el.textContent = TEXTS[random(TEXTS.length)];
    if (random(4) !== 0) el.setAttribute("for", IDS[random(IDS.length)]);
  }
  const parents = [container, ...container.querySelectorAll("div, label")];
  const parent = parents[random(parents.length)];
  parent.insertBefore(el, parent.childNodes[random(parent.childNodes.length + 1)] ?? null);
}

function edit(container: any, random: (n: number) => number, n: number): void {
  const all = container.querySelectorAll("*");
  const target = all[random(all.length)];
  switch (random(6)) {
    case 0:
      target.id = IDS[random(IDS.length)];
      break;
    case 1:
      target.setAttribute("for", IDS[random(IDS.length)]);
      break;
    case 2:
      target.setAttribute("type", TYPES[random(TYPES.length)]);
      break;
    case 3:
      container.insertBefore(target, container.firstChild);
      break;
    case 4:
      container.append(target);
      break;
    default:
      appendRandom(container, random, n);
  }
}

function associations(lib: Lib, container: any): unknown {
  return {
    labels: Array.from(container.querySelectorAll("input, textarea"), (el: any) => el.labels && describeAll(el.labels)),
    controls: Array.from(container.querySelectorAll("label"), (el: any) => el.control?.dataset.n),
    byLabelText: [container, ...container.querySelectorAll("div")].map((root) =>
      TEXTS.map((text) => describeAll(lib.queryAllByLabelText(root, text))),
    ),
    byRole: TEXTS.map((name) => describeAll(lib.queryAllByRole(container, "textbox", { name }))),
  };
}

function history(lib: Lib, container: any, seed: number): unknown[] {
  const random = mulberry32(seed);
  for (let n = 0; n < 24; n++) appendRandom(container, random, n);
  const steps = [associations(lib, container)];
  for (let step = 0; step < 12; step++) {
    edit(container, random, 24 + step);
    steps.push(associations(lib, container));
  }
  return steps;
}

describe("labels with duplicate ids — https://html.spec.whatwg.org/#the-label-element", () => {
  test.each(Array.from({ length: 30 }, (_, i) => i + 1))("random tree and edits, seed %i", (seed) => {
    const reference = new JSDOM("<!doctype html><body><div data-n='root'></div></body>").window.document;
    document.body.innerHTML = "<div data-n='root'></div>";
    expect(history(ours as unknown as Lib, document.body.firstChild, seed)).toEqual(
      history(stock, reference.body.firstChild, seed),
    );
  });

  test.each(Array.from({ length: 10 }, (_, i) => i + 101))("random detached tree and edits, seed %i", (seed) => {
    const reference = new JSDOM("<!doctype html><body></body>").window.document;
    expect(history(ours as unknown as Lib, document.createElement("div"), seed)).toEqual(
      history(stock, reference.createElement("div"), seed),
    );
  });
});
