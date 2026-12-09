/**
 * The display shortcuts on elements with a style attribute.
 *
 * css/cascade.ts answers "is it display: none" (isDisplayNone) and "what is its display"
 * (computedDisplay) from the UA display and the rule index's display buckets, without building a
 * style record. A style attribute that declares neither `display` nor `all` cannot change the
 * element's own display: a custom property it sets only reaches display through an author
 * `display: var()` rule, which the buckets hold, and without an inline display declaration
 * importance decides nothing. So the shortcuts also answer for elements whose style attribute
 * lacks display (floating-ui positioned popups, CSS-variable props, virtualized rows), and
 * checkVisibility's content-visibility step skips the record when no sheet applies.
 *
 * Every fixture is read through the consumers of those shortcuts (checkVisibility(), focus(),
 * isInaccessible and getComputedStyle().display up the ancestor chain). It must answer as
 * pinned, as jsdom 31's cascade and stock Testing Library on it do (jsdom has no
 * checkVisibility()), and as the same document does once an unmatched shadow sheet turns the
 * shortcuts off. The cascade does not expand `all` yet, so the fixtures with an inline `all` are
 * only checked against the full cascade: jsdom 31 resets display with `all: initial` and
 * `all: unset`, while both of our paths keep the author `display: none`.
 *
 * Specs:
 *   CSS Cascade 5 §6 cascading, origins and importance — https://drafts.csswg.org/css-cascade-5/#cascading, https://drafts.csswg.org/css-cascade-5/#cascade-origin
 *   CSS Cascade 5 §3.1 the all shorthand — https://drafts.csswg.org/css-cascade-5/#all-shorthand
 *   CSS Style Attributes — https://drafts.csswg.org/css-style-attr/#interpret
 *   CSS Variables 2 §3 using cascading variables — https://drafts.csswg.org/css-variables-2/#using-variables
 *   CSS Values 4 keywords (ASCII case-insensitive) — https://drafts.csswg.org/css-values-4/#keywords
 *   CSS Display 3 §2.6 display: none — https://drafts.csswg.org/css-display-3/#valdef-display-none
 *   CSS Contain 2 §4 content-visibility — https://drafts.csswg.org/css-contain-2/#content-visibility
 *   CSSOM View checkVisibility() — https://drafts.csswg.org/cssom-view/#dom-element-checkvisibility
 *   HTML §6.6.3 focusable area, being rendered — https://html.spec.whatwg.org/#focusable-area, https://html.spec.whatwg.org/#being-rendered
 *   HTML §15.3.1 hidden elements — https://html.spec.whatwg.org/#hidden-elements
 *   WAI-ARIA 1.2 §7.1 excluding elements from the accessibility tree — https://www.w3.org/TR/wai-aria-1.2/#tree_exclusion
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { JSDOM } from "jsdom";
import { isInaccessible as stockIsInaccessible } from "@testing-library/dom";
import { createWindow } from "@ctrl/dom";
import { isInaccessible } from "@ctrl/dom/aria";
import { $impl, computedDisplay, isDisplayNone } from "@ctrl/dom/internal";

/* eslint-disable @typescript-eslint/no-explicit-any */

const style = (css: string): string => `<style>${css}</style>`;

type Mutate = (document: any) => void;
const unchanged: Mutate = () => {};

interface Page {
  name: string;
  /** `<head>` markup: the author sheets, or none. */
  head: string;
  /** `<body>` markup with the element to ask about, `#t`. */
  body: string;
  /** A write after the first read (cached answers have to notice it). */
  mutate: Mutate;
}

interface Fixture extends Page {
  /** checkVisibility(), focus() moved focus to #t, isInaccessible(#t). */
  expected: [visible: boolean, focusable: boolean, inaccessible: boolean];
}

const SHOWN: Fixture["expected"] = [true, true, false];
const HIDDEN: Fixture["expected"] = [false, false, true];
/** checkVisibility step 2 only: the element still has a box, so it stays focusable and in the accessibility tree. */
const SKIPPED: Fixture["expected"] = [false, true, false];

const FIXTURES: Fixture[] = [
  {
    name: "inline style without display under a class rule display: none",
    head: style(".x { display: none }"),
    body: `<div class="x" style="color: red; --x: 1px"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline style without display on the element a class rule hides",
    head: style(".x { display: none }"),
    body: `<button id="t" class="x" style="width: 1px">b</button>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline style without display, no rule matches",
    head: style(".x { display: none } .y { color: red }"),
    body: `<div class="y" style="color: red; --x: 1px"><button id="t" style="width: 1px">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "inline display: none, no sheet",
    head: "",
    body: `<div style="color: red; display: none"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline display: none, a sheet that matches nothing",
    head: style(".never { display: block }"),
    body: `<div style="display: none"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline display: block beats author display: none",
    head: style(".x { display: none }"),
    body: `<div class="x" style="display: block"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "author display: none !important beats inline display: block",
    head: style(".x { display: none !important }"),
    body: `<div class="x" style="display: block"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "author display: none !important on an element whose inline style lacks display",
    head: style(".x { display: none !important }"),
    body: `<div class="x" style="color: red"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline display: block !important beats author display: none !important",
    head: style(".x { display: none !important }"),
    body: `<div class="x" style="display: block !important"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "inline --x: none feeds an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div class="x" style="--x: none"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline --x: block feeds an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div class="x" style="--x: block"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    // Keywords are ASCII case-insensitive (https://drafts.csswg.org/css-values-4/#keywords).
    name: "inline --x: NONE feeds an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div class="x" style="--x: NONE"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    // https://drafts.csswg.org/css-display-3/#the-display-properties (the short form serializes).
    name: "inline --x: Block flow feeds an author display: var(--x), which serializes as block",
    head: style(".x { display: var(--x) }"),
    body: `<div class="x" style="--x: Block flow"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "inline --x: nOnE on a parent, inherited into an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div style="--x: nOnE"><div class="x" style="color: red"><button id="t">b</button></div></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline --x: none on a parent, inherited into an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div style="--x: none"><div class="x" style="color: red"><button id="t">b</button></div></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline display: var(--x) with --x: none inherited, no sheet",
    head: "",
    body: `<div style="--x: none"><div style="display: var(--x)"><button id="t">b</button></div></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "author display: inherit under an inline display: none parent",
    head: style(".c { display: inherit }"),
    body: `<div style="display: none"><div class="c" style="color: red"><button id="t">b</button></div></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline styles everywhere, no sheet",
    head: "",
    body: `<div style="color: red; --x: none"><span style="transform: translateX(4px)"><button id="t" style="width: 1px">b</button></span></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "[hidden] with an inline style that lacks display, no sheet",
    head: "",
    body: `<div hidden style="color: red"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "[hidden] with an inline style that lacks display, a sheet that matches nothing",
    head: style(".never { display: none }"),
    body: `<div hidden style="color: red"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    // Testing Library excludes `element.hidden === true` whatever its display.
    name: "[hidden] with inline display: block",
    head: "",
    body: `<div hidden style="display: block"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: [true, true, true],
  },
  {
    name: "<template> with an inline style",
    head: style(".never { display: none }"),
    body: `<template id="t" tabindex="0" style="color: red"></template>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "closed <dialog> with an inline style",
    head: "",
    body: `<dialog style="color: red"><button id="t">b</button></dialog>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "hidden [popover] with an inline style",
    head: style(".never { display: none }"),
    body: `<div popover style="color: red"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    // input[type=hidden i] { display: none !important } beats the inline declaration.
    name: "input[type=hidden] with inline display: block",
    head: "",
    body: `<input type="hidden" id="t" style="display: block">`,
    mutate: unchanged,
    expected: HIDDEN,
  },
  {
    name: "inline content-visibility: hidden on an ancestor, no sheet",
    head: "",
    body: `<div style="content-visibility: hidden"><button id="t" style="color: red">b</button></div>`,
    mutate: unchanged,
    expected: SKIPPED,
  },
  {
    name: "content-visibility: hidden from a sheet on an inline-styled ancestor",
    head: style(".cv { content-visibility: hidden }"),
    body: `<div class="cv" style="color: red"><button id="t">b</button></div>`,
    mutate: unchanged,
    expected: SKIPPED,
  },
  {
    name: "content-visibility: hidden on the element itself hides only its contents",
    head: "",
    body: `<div style="color: red"><button id="t" style="content-visibility: hidden">b</button></div>`,
    mutate: unchanged,
    expected: SHOWN,
  },
  {
    name: "after a first read: style.display = 'none' on an inline-styled ancestor",
    head: "",
    body: `<div id="w" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.display = "none";
    },
    expected: HIDDEN,
  },
  {
    name: "after a first read: setAttribute('style', 'display: none') with a sheet that matches nothing",
    head: style(".never { display: none }"),
    body: `<div id="w" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").setAttribute("style", "display: none");
    },
    expected: HIDDEN,
  },
  {
    name: "after a first read: style.setProperty('display', 'block', 'important') against author display: none !important",
    head: style(".x { display: none !important }"),
    body: `<div id="w" class="x" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.setProperty("display", "block", "important");
    },
    expected: SHOWN,
  },
  {
    name: "after a first read: removeAttribute('style') drops the inline display: block that beat author display: none",
    head: style(".x { display: none }"),
    body: `<div id="w" class="x" style="display: block"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").removeAttribute("style");
    },
    expected: HIDDEN,
  },
  {
    name: "after a first read: style.removeProperty('display') keeps the rest of the inline style",
    head: "",
    body: `<div id="w" style="display: none; color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.removeProperty("display");
    },
    expected: SHOWN,
  },
  {
    name: "after a first read: style.setProperty('--x', 'none') feeds an author display: var(--x)",
    head: style(".x { display: var(--x) }"),
    body: `<div id="w" class="x" style="--x: block"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.setProperty("--x", "none");
    },
    expected: HIDDEN,
  },
  {
    name: "after a first read: classList.add() of a display: none class on an inline-styled ancestor",
    head: style(".x { display: none }"),
    body: `<div id="w" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").classList.add("x");
    },
    expected: HIDDEN,
  },
  {
    name: "after a first read: style.contentVisibility = 'hidden' on an inline-styled ancestor, no sheet",
    head: "",
    body: `<div id="w" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.contentVisibility = "hidden";
    },
    expected: SKIPPED,
  },
];

/** Inline `all` (https://drafts.csswg.org/css-cascade-5/#all-shorthand), which the shortcuts leave to the full cascade. */
const ALL_PAGES: Page[] = [
  {
    name: "inline all: initial against author display: none",
    head: style(".x { display: none }"),
    body: `<div class="x" style="all: initial"><button id="t">b</button></div>`,
    mutate: unchanged,
  },
  {
    name: "inline all: unset against author display: none",
    head: style(".x { display: none }"),
    body: `<div class="x" style="all: unset"><button id="t">b</button></div>`,
    mutate: unchanged,
  },
  {
    name: "inline all: initial, no sheet",
    head: "",
    body: `<div style="all: initial"><button id="t">b</button></div>`,
    mutate: unchanged,
  },
  {
    name: "after a first read: style.cssText = 'all: initial' against author display: none",
    head: style(".x { display: none }"),
    body: `<div id="w" class="x" style="color: red"><button id="t">b</button></div>`,
    mutate: (document) => {
      document.getElementById("w").style.cssText = "all: initial";
    },
  },
];

/** Opens a shadow root with a sheet: mainRuleIndex then returns undefined and every read takes the full cascade. */
function turnShortcutsOff(document: any): void {
  const gate = document.body.appendChild(document.createElement("div"));
  gate.attachShadow({ mode: "open" }).innerHTML = "<style>.ctrl-dom-never-matches { color: red }</style>";
}

function html(p: Page): string {
  return `<!doctype html><html><head>${p.head}</head><body>${p.body}</body></html>`;
}

function chain(el: any): any[] {
  const out = [];
  for (let n = el; n !== null; n = n.parentElement) out.push(n);
  return out;
}

interface Answers {
  visible: boolean;
  focusable: boolean;
  inaccessible: boolean;
  /** getComputedStyle(n).display for #t and each ancestor element. */
  display: string[];
}

function read(window: any): Answers {
  const document = window.document;
  const t = document.getElementById("t");
  const visible = t.checkVisibility();
  const inaccessible = isInaccessible(t);
  t.focus();
  const focusable = document.activeElement === t;
  const display = chain(t).map((n) => window.getComputedStyle(n).display);
  return { visible, focusable, inaccessible, display };
}

/** Our answers after `p.mutate`, through the shortcuts or (with `shortcutsOff`) the full cascade. */
function ours(p: Page, shortcutsOff: boolean): Answers {
  const window: any = createWindow({ html: html(p) });
  onTestFinished(() => window.close());
  if (shortcutsOff) turnShortcutsOff(window.document);
  read(window);
  window.document.activeElement.blur();
  p.mutate(window.document);
  return read(window);
}

/** jsdom 31's cascade and stock Testing Library after `p.mutate`. */
function theirs(p: Page): Omit<Answers, "visible"> {
  const { window } = new JSDOM(html(p));
  onTestFinished(() => window.close());
  const document = window.document;
  p.mutate(document);
  const t = document.getElementById("t")!;
  const inaccessible = stockIsInaccessible(t);
  t.focus();
  const focusable = document.activeElement === t;
  const display = chain(t).map((n) => window.getComputedStyle(n).display);
  return { focusable, inaccessible, display };
}

describe("display: none through the shortcuts on inline-styled elements — https://drafts.csswg.org/css-display-3/#valdef-display-none", () => {
  test.each(FIXTURES)("$name: answers as pinned, and as jsdom 31 and stock Testing Library", (f) => {
    const [visible, focusable, inaccessible] = f.expected;
    const o = ours(f, false);
    expect({ visible: o.visible, focusable: o.focusable, inaccessible: o.inaccessible }).toEqual({
      visible,
      focusable,
      inaccessible,
    });
    expect({ focusable: o.focusable, inaccessible: o.inaccessible, display: o.display }).toEqual(theirs(f));
  });

  test.each<Page>([...FIXTURES, ...ALL_PAGES])(
    "$name: answers as the full cascade does — https://drafts.csswg.org/css-cascade-5/#cascading",
    (p) => {
      expect(ours(p, false)).toEqual(ours(p, true));
    },
  );
});

/** Whether `el` has a style record (css/cascade.ts styleRecord caches it on the node). */
function hasStyleRecord(el: any): boolean {
  return (el[$impl].cache?.style ?? null) !== null;
}

const PROBE_BODY = `<div id="w" style="color: red; --x: 1px; transform: translateX(4px)"><button id="t" style="width: 10px">b</button></div>`;
const NO_SHEET = "";
const UNMATCHED_SHEET = style(".never { display: none } .y { display: var(--x) } .z { color: red }");

describe("no style record for a style attribute that declares neither display nor all — https://drafts.csswg.org/css-cascade-5/#all-shorthand", () => {
  // checkVisibility() with a sheet is not listed: step 2 reads content-visibility, which no rule
  // index summary covers, so it still builds a record per ancestor whenever a sheet applies.
  test.each<[reader: string, head: string, read: (window: any, t: any) => unknown]>([
    ["isDisplayNone", NO_SHEET, (_window, t) => [isDisplayNone(t.parentElement[$impl]), isDisplayNone(t[$impl])]],
    [
      "isDisplayNone",
      UNMATCHED_SHEET,
      (_window, t) => [isDisplayNone(t.parentElement[$impl]), isDisplayNone(t[$impl])],
    ],
    ["computedDisplay", NO_SHEET, (_window, t) => [computedDisplay(t.parentElement[$impl]), computedDisplay(t[$impl])]],
    [
      "computedDisplay",
      UNMATCHED_SHEET,
      (_window, t) => [computedDisplay(t.parentElement[$impl]), computedDisplay(t[$impl])],
    ],
    [
      "getComputedStyle().display",
      NO_SHEET,
      (window, t) => [window.getComputedStyle(t.parentElement).display, window.getComputedStyle(t).display],
    ],
    [
      "getComputedStyle().display",
      UNMATCHED_SHEET,
      (window, t) => [window.getComputedStyle(t.parentElement).display, window.getComputedStyle(t).display],
    ],
    ["focus()", NO_SHEET, (_window, t) => t.focus()],
    ["focus()", UNMATCHED_SHEET, (_window, t) => t.focus()],
    ["isInaccessible", NO_SHEET, (_window, t) => isInaccessible(t)],
    ["isInaccessible", UNMATCHED_SHEET, (_window, t) => isInaccessible(t)],
    ["checkVisibility()", NO_SHEET, (_window, t) => t.checkVisibility()],
  ])("%s with head %j reads #t and its inline-styled parent without one", (_reader, head, readAnswer) => {
    const window: any = createWindow({
      html: `<!doctype html><html><head>${head}</head><body>${PROBE_BODY}</body></html>`,
    });
    onTestFinished(() => window.close());
    const t = window.document.getElementById("t");
    readAnswer(window, t);
    expect([hasStyleRecord(t.parentElement), hasStyleRecord(t)]).toEqual([false, false]);
  });

  // The shortcut answers that need a rule index or UA fact, on an element whose style attribute
  // lacks display: each row reads one branch of isDisplayNone / computedDisplay.
  test.each<[branch: string, head: string, body: string, read: (t: any) => unknown, answer: unknown]>([
    [
      "computedDisplay: the one matching author rule's keyword",
      style(".f { display: flex } .never { display: none }"),
      `<div id="t" class="f" style="color: red">b</div>`,
      (t) => computedDisplay(t[$impl]),
      "flex",
    ],
    [
      "isDisplayNone: no rule may set display: none",
      style(".f { display: flex }"),
      `<div id="t" class="f" style="color: red">b</div>`,
      (t) => isDisplayNone(t[$impl]),
      false,
    ],
    [
      "isDisplayNone: the lone universal display: none rule does not match",
      style("[data-hide] { display: none }"),
      `<div id="t" style="color: red">b</div>`,
      (t) => isDisplayNone(t[$impl]),
      false,
    ],
    [
      "isDisplayNone: UA display: none !important beats a matching author rule",
      style("input { display: block }"),
      `<input id="t" type="hidden" style="color: red">`,
      (t) => isDisplayNone(t[$impl]),
      true,
    ],
  ])("%s, without a record", (_branch, head, body, readAnswer, answer) => {
    const window: any = createWindow({ html: `<!doctype html><html><head>${head}</head><body>${body}</body></html>` });
    onTestFinished(() => window.close());
    const t = window.document.getElementById("t");
    expect([readAnswer(t), hasStyleRecord(t)]).toEqual([answer, false]);
  });

  // An inline `all` has to keep #w on the full cascade too: the cascade does not expand `all` yet,
  // so the answers alone cannot tell the paths apart. A content-visibility declaration keeps
  // checkVisibility step 2 on it while display stays on the shortcuts.
  test.each<[declaration: string, read: (w: any) => unknown, answer: unknown]>([
    ["display: block", (w) => isDisplayNone(w[$impl]), false],
    ["all: initial", (w) => isDisplayNone(w[$impl]), false],
    ["content-visibility: visible", (w) => w.firstElementChild.checkVisibility(), true],
  ])("the probe sees the record that an inline %s declaration still builds", (declaration, readAnswer, answer) => {
    const window: any = createWindow({
      html: `<!doctype html><html><head></head><body><div id="w" style="${declaration}"><button id="t">b</button></div></body></html>`,
    });
    onTestFinished(() => window.close());
    const w = window.document.getElementById("w");
    expect([readAnswer(w), hasStyleRecord(w)]).toEqual([answer, true]);
  });
});
