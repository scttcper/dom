/**
 * The `hidden` and `popover` shortcuts of the display and visibility fast paths.
 *
 * Without author styles, css/cascade.ts answers "is it display: none" and "what is its
 * visibility" from two facts it keeps up to date instead of looking: an element flag set while it
 * has a `hidden` or `popover` attribute (F_HIDDEN_OR_POPOVER), and a sticky per-document flag set
 * once the document has had an element the UA sheet can collapse (`tr`, `tbody`, `col`, ...:
 * Document[$tableCollapseTagSeen]). Both are only right if every way such an element or attribute
 * comes to exist sets them, so each way below builds a hidden table row (or a hidden or popover
 * element) and expects the fast path to give what a computed style declaration gives, in a
 * document with no style sheet and in one whose sheet matches nothing.
 *
 * Specs:
 *   HTML §15.3.1 Hidden elements — https://html.spec.whatwg.org/#hidden-elements
 *   HTML §15.3.10 Tables, `visibility: collapse` on hidden rows and columns — https://html.spec.whatwg.org/#tables-2
 *   HTML §6.12 The popover attribute — https://html.spec.whatwg.org/#the-popover-attribute
 *   HTML §6.1 The hidden attribute, hidden until found — https://html.spec.whatwg.org/#the-hidden-attribute
 *   CSS Display 4 §4 visibility — https://drafts.csswg.org/css-display-4/#visibility
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { createWindow } from "@ctrl/dom";
import { $impl, computedVisibility, isDisplayNone } from "@ctrl/dom/internal";

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROW = "<table><tbody><tr hidden><td><button id=t>x</button></td></tr></tbody></table>";
const XHTML = "http://www.w3.org/1999/xhtml";

type Way = (document: any, window: any) => any;
/** [how the element comes to exist, builds it and returns the element to ask about, [display is none, visibility]]. */
const WAYS: Array<[name: string, build: Way, expected: [displayNone: boolean, visibility: string]]> = [
  ["a hidden row in the document's own markup", (document) => document.getElementById("initial"), [false, "collapse"]],
  [
    "a hidden row set with innerHTML",
    (document) => {
      document.body.innerHTML = ROW;
      return document.getElementById("t");
    },
    [false, "collapse"],
  ],
  [
    "a hidden row inserted with insertAdjacentHTML",
    (document) => {
      document.body.insertAdjacentHTML("beforeend", ROW);
      return document.getElementById("t");
    },
    [false, "collapse"],
  ],
  [
    "a row built with createElement and setAttribute",
    (document) => {
      const table = document.body.appendChild(document.createElement("table"));
      const row = table.appendChild(document.createElement("tr"));
      row.setAttribute("hidden", "");
      return row.appendChild(document.createElement("td")).appendChild(document.createElement("button"));
    },
    [false, "collapse"],
  ],
  [
    "row.hidden = true after the answer was already read",
    (document) => {
      document.body.innerHTML = ROW.replace(" hidden", "");
      const button = document.getElementById("t");
      void computedVisibility(button[$impl]);
      button.closest("tr").hidden = true;
      return button;
    },
    [false, "collapse"],
  ],
  [
    "toggleAttribute on a parsed row",
    (document) => {
      document.body.innerHTML = ROW.replace(" hidden", "");
      const button = document.getElementById("t");
      void computedVisibility(button[$impl]);
      document.querySelector("tbody tr:not([hidden])").toggleAttribute("hidden");
      return button;
    },
    [false, "collapse"],
  ],
  [
    "cloneNode(true) of a table with a hidden row",
    (document) => {
      document.body.innerHTML = ROW;
      const clone = document.body.firstChild.cloneNode(true);
      document.body.replaceChildren(clone);
      return clone.querySelector("button");
    },
    [false, "collapse"],
  ],
  [
    "a clone of template contents",
    (document) => {
      document.body.innerHTML = `<template>${ROW}</template>`;
      document.body.append(document.body.firstChild.content.cloneNode(true));
      return document.querySelector("body > table button");
    },
    [false, "collapse"],
  ],
  [
    "importNode from another document",
    (document) => {
      const other = document.implementation.createHTMLDocument("");
      other.body.innerHTML = ROW;
      return document.body.appendChild(document.importNode(other.body.firstChild, true)).querySelector("button");
    },
    [false, "collapse"],
  ],
  [
    "adoption from another document",
    (document) => {
      const other = document.implementation.createHTMLDocument("");
      other.body.innerHTML = ROW;
      return document.body.appendChild(other.body.firstChild).querySelector("button");
    },
    [false, "collapse"],
  ],
  [
    "a DOMParser document",
    (_document, window) => new window.DOMParser().parseFromString(ROW, "text/html").getElementById("t"),
    [false, "collapse"],
  ],
  [
    "a row in an XML document",
    (document) => {
      const xml = document.implementation.createDocument(XHTML, "html", null);
      const row = xml.documentElement.appendChild(xml.createElementNS(XHTML, "tr"));
      row.setAttribute("hidden", "");
      return row.appendChild(xml.createElementNS(XHTML, "td")).appendChild(xml.createElementNS(XHTML, "button"));
    },
    [false, "collapse"],
  ],
  [
    "a hidden colgroup",
    (document) => {
      document.body.innerHTML = "<table><colgroup hidden id=t></colgroup></table>";
      return document.getElementById("t");
    },
    [true, "collapse"],
  ],
  [
    "a hidden div",
    (document) => {
      document.body.innerHTML = "<div hidden id=t>x</div>";
      return document.getElementById("t");
    },
    [true, "visible"],
  ],
  [
    "hidden removed after the answer was already read",
    (document) => {
      document.body.innerHTML = "<div hidden id=t>x</div>";
      const element = document.getElementById("t");
      void isDisplayNone(element[$impl]);
      element.removeAttribute("hidden");
      return element;
    },
    [false, "visible"],
  ],
  [
    "hidden=until-found",
    (document) => {
      document.body.innerHTML = "<div hidden=until-found id=t>x</div>";
      return document.getElementById("t");
    },
    [false, "visible"],
  ],
  [
    "a parsed popover that is not showing",
    (document) => {
      document.body.innerHTML = "<div popover id=t>x</div>";
      return document.getElementById("t");
    },
    [true, "visible"],
  ],
  [
    "popover set after the answer was already read",
    (document) => {
      document.body.innerHTML = "<div id=t>x</div>";
      const element = document.getElementById("t");
      void isDisplayNone(element[$impl]);
      element.setAttribute("popover", "");
      return element;
    },
    [true, "visible"],
  ],
];

const INITIAL = "<table><tbody><tr hidden><td><button id=initial>x</button></td></tr></tbody></table>";

describe.each([
  ["no style sheet", ""],
  ["a sheet that matches nothing", "<style>.unused{color:red}</style>"],
])("hidden elements with %s — https://html.spec.whatwg.org/#hidden-elements", (_name, sheet) => {
  test.each(WAYS)("%s", (_way, build, expected) => {
    const window: any = createWindow({
      html: `<!doctype html><html><head>${sheet}</head><body>${INITIAL}</body></html>`,
    });
    onTestFinished(() => window.close());
    const element = build(window.document, window);
    const computed = window.getComputedStyle(element);
    expect([computed.display === "none", computed.visibility]).toEqual(expected);
    expect([isDisplayNone(element[$impl]), computedVisibility(element[$impl])]).toEqual(expected);
  });
});
