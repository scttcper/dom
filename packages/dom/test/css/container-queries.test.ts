/**
 * @container size queries in the cascade. There is no layout, so every query container is taken to
 * be the size of the viewport (docs/deviations.md).
 *
 * Specs:
 *   CSS Conditional 5 — @container: https://drafts.csswg.org/css-conditional-5/#container-rule
 *     size features: https://drafts.csswg.org/css-conditional-5/#size-container
 *   Media Queries 5 — evaluating (Kleene logic, unknown features):
 *     https://drafts.csswg.org/mediaqueries-5/#evaluating
 */
import { describe, expect, test } from "vitest";
import { createWindow } from "@ctrl/dom";

/* eslint-disable @typescript-eslint/no-explicit-any */
function page(css: string): { window: any; p: any } {
  const window = createWindow({ width: 1024, height: 768 }) as any;
  window.document.head.innerHTML = `<style>${css}</style>`;
  window.document.body.innerHTML = "<p>x</p>";
  return { window, p: window.document.querySelector("p") };
}

/** Whether a rule inside `@container <condition>` applies on a 1024×768 viewport. */
function applies(condition: string): boolean {
  const { window, p } = page(`p { top: 1px } @container ${condition} { p { top: 2px } }`);
  return window.getComputedStyle(p).top === "2px";
}

describe("@container — https://drafts.csswg.org/css-conditional-5/#container-rule", () => {
  test("rules apply only while the condition matches the viewport", () => {
    const { window, p } = page("p { display: none } @container (min-width: 512px) { p { display: flex } }");
    expect(window.getComputedStyle(p).display).toBe("flex");
    window.resizeTo(500, 768);
    expect(window.getComputedStyle(p).display).toBe("none");
  });

  test("a layer inside an appended container ranks after existing layers", () => {
    const { window, p } = page("@layer base { p { opacity: .1 } } @layer theme { p { opacity: .2 } }");
    expect(window.getComputedStyle(p).opacity).toBe("0.2");
    const style = window.document.createElement("style");
    style.textContent = "@container (min-width: 1px) { @layer overrides { p { opacity: .3 } } }";
    window.document.head.append(style);
    expect(window.getComputedStyle(p).opacity).toBe("0.3");
  });

  test("an element shown by a matching rule can be focused", () => {
    const { window, p } = page("p { display: none } @container (min-width: 512px) { p { display: flex } }");
    p.tabIndex = 0;
    p.focus();
    expect(window.document.activeElement).toBe(p);
  });

  test("nested in a style rule, its declarations apply to that rule's elements", () => {
    const { window, p } = page("p { top: 1px; @container (width > 40em) { top: 2px } }");
    expect(window.getComputedStyle(p).top).toBe("2px");
  });

  test("a container name is not looked up; one matching condition of a list is enough", () => {
    expect([
      applies("card (min-width: 400px)"),
      applies("card (min-width: 4000px)"),
      applies("a (width > 4000px), b (width > 400px)"),
      applies("a (width > 4000px), b (width > 5000px)"),
    ]).toEqual([true, false, true, false]);
  });
});

describe("size features — https://drafts.csswg.org/css-conditional-5/#size-container", () => {
  test.each([
    ["(inline-size >= 1024px)", true],
    ["(inline-size < 1024px)", false],
    ["(min-block-size: 768px)", true],
    ["(height > 768px)", false],
    ["(400px < width <= 1024px)", true],
    ["(orientation: landscape)", true],
    ["(max-aspect-ratio: 1/1)", false],
    ["not (width < 400px)", true],
    ["(width > 400px) and (height > 400px)", true],
    ["(width > 4000px) or (height > 400px)", true],
  ])("%s: %s", (condition, expected) => {
    expect(applies(condition)).toBe(expected);
  });

  test.each([
    "(hover)",
    "(color)",
    "(device-width: 1024px)",
    "not (hover)",
    "style(--x: 1)",
    "not style(--x: 1)",
    "card",
  ])("%s is unknown and does not apply (https://drafts.csswg.org/mediaqueries-5/#evaluating)", (condition) => {
    expect(applies(condition)).toBe(false);
  });

  test("inline-size stays unknown to @media", () => {
    const { window } = page("");
    expect(window.matchMedia("(inline-size > 1px)").matches).toBe(false);
  });
});
