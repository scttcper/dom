/**
 * Right-to-left matching of complex selectors. A run of descendant combinators takes the nearest
 * matching ancestor for every compound but its last, instead of retrying higher ones.
 *
 * Specs:
 *   Selectors 4 §16 combinators — https://drafts.csswg.org/selectors-4/#combinators
 *   Selectors 4 §17 matching a selector — https://drafts.csswg.org/selectors-4/#match-a-selector-against-an-element
 *   Selectors 4 §4.5 :has() — https://drafts.csswg.org/selectors-4/#relational
 *   CSS Scoping §3.2 :host — https://drafts.csswg.org/css-scoping-1/#host-selector
 */
import { describe, expect, test } from "vitest";
import { createWindow, type Element } from "@ctrl/dom";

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
    expect(Array.from(document.querySelectorAll(selector))).toEqual([el]);
    expect(el.closest(selector)).toBe(el);
  });

  test("one ancestor does not count for two compounds of a run", () => {
    const document = createWindow().document;
    document.body!.innerHTML = '<i class="a"><i class="b"><i id="x" class="c">';
    expect(document.getElementById("x")!.matches(".a .b .b .c")).toBe(false);
    expect(document.getElementById("x")!.matches(".b .a .c")).toBe(false);
  });

  test("a relative selector must still reach its :has() anchor", () => {
    const { document } = createWindow();
    document.body!.innerHTML = "<main><div><div><div><p></p></div></div></div></main>";
    const main = document.querySelector("main")!;
    expect(main.matches(":has(> div div p)")).toBe(true);
    expect(main.matches(":has(> body div p)")).toBe(false);
  });

  test("the leftmost compound can match the shadow host", () => {
    const window = createWindow();
    const host = window.document.body!.appendChild(window.document.createElement("div"));
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = "<style>:host div p { opacity: 0.5 }</style><div><p></p></div>";
    expect(window.getComputedStyle(root.querySelector("p")!).opacity).toBe("0.5");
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
