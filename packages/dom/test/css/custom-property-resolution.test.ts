/**
 * CSS Variables 2, substitution and dependency cycles — https://drafts.csswg.org/css-variables-2/#substitute-a-var
 * and https://drafts.csswg.org/css-variables-2/#cycles
 * CSSOM, resolved declarations and enumeration — https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle
 */
import { describe, expect, onTestFinished, test } from "vitest";
import { createWindow, type HTMLElement } from "../../src/index.ts";
import { $impl } from "../../src/internal.ts";
import { computedValueOf, customPropertyNames, styleRecord } from "../../src/css/cascade.ts";

function page(css: string) {
  const w = createWindow({ html: `<!doctype html><style>${css}</style><div class=x tabindex=0><i></i></div>` });
  onTestFinished(() => w.close());
  return { w, x: w.document.querySelector(".x") as HTMLElement };
}

function values(css: string, properties: string[]) {
  const fast = page(css);
  const computed = fast.w.getComputedStyle(fast.x);
  const observed = properties.map((p) => computed.getPropertyValue(p));
  // A fresh full cascade, bypassing the computed declaration's property shortcuts and caches.
  const slow = page(css);
  const record = styleRecord(slow.x[$impl]);
  expect(observed).toEqual(properties.map((p) => computedValueOf(record, p)));
  return observed;
}

describe("substitute a var() — https://drafts.csswg.org/css-variables-2/#substitute-a-var", () => {
  test.each(["#var(--a)", "@var(--a)", "url(var(--a))"])("preserves the literal tokens in %s", (text) => {
    expect(values(`.x{--a:red;--b:${text}}`, ["--b"])).toEqual([text]);
  });

  test("an ordinary property cannot be substituted even when its bloom bit is set", () => {
    const observed = ["--lo", "--xy"].map((name) =>
      values(`.x{${name}:1;color:red;background-color:var(color)}`, ["background-color"]),
    );
    expect(observed).toEqual([["rgba(0, 0, 0, 0)"], ["rgba(0, 0, 0, 0)"]]);
  });

  test("a chain of 6,000 acyclic references computes its terminal value", () => {
    const chain = Array.from({ length: 5999 }, (_, i) => `--v${i + 1}:var(--v${i})`).join(";");
    expect(values(`.x{--v0:red;${chain};color:var(--v5999)}`, ["color"])).toEqual(["red"]);
  });

  test("an inherited literal NUL survives repeated reads from the root's custom value cache", () => {
    const { w, x } = page("");
    (w.document.documentElement as HTMLElement).style.setProperty("--a", "\0");
    const computed = w.getComputedStyle(x);
    const fast = [computed.getPropertyValue("--a"), computed.getPropertyValue("--a")];
    const slow = styleRecord(x[$impl]);
    expect(fast).toEqual([computedValueOf(slow, "--a"), computedValueOf(slow, "--a")]);
    expect(fast).toEqual(["\0", "\0"]);
  });
});

describe("dependency cycles — https://drafts.csswg.org/css-variables-2/#cycles", () => {
  test.each([
    ["--a", "--b"],
    ["--b", "--a"],
  ])("reading %s first invalidates both members and permits a fallback outside the cycle", (first, second) => {
    expect(values(".x{--a:var(--b,red);--b:var(--a,blue);--c:var(--b,green)}", [first, second, "--c"])).toEqual([
      "",
      "",
      "green",
    ]);
  });

  test("fallback edges joining an active cycle invalidate the whole component", () => {
    expect(
      values(".x{--a:var(--b,var(--c));--b:var(--a,red);--c:var(--b,blue);--d:var(--c,green)}", [
        "--a",
        "--b",
        "--c",
        "--d",
      ]),
    ).toEqual(["", "", "", "green"]);
  });
});

describe("getComputedStyle — https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle", () => {
  test("repeated enumeration reuses sorted valid names until an inherited declaration changes", () => {
    const { w, x } = page(":root{--z:0;--a:1;--bad:initial}");
    const names = customPropertyNames(x[$impl], null);
    const computed = w.getComputedStyle(x);
    expect(names).toEqual(["--a", "--z"]);
    expect(computed.item(computed.length - 2)).toBe("--a");
    expect(customPropertyNames(x[$impl], null)).toBe(names);
    (w.document.documentElement as HTMLElement).style.setProperty("--a", "initial");
    expect(customPropertyNames(x[$impl], null)).toEqual(["--z"]);

    const focus = page(".x:focus{--b:1}");
    const child = focus.x.firstElementChild![$impl];
    expect(customPropertyNames(child, null)).toEqual([]);
    (focus.x as HTMLElement & { focus(): void }).focus();
    expect(customPropertyNames(child, null)).toEqual(["--b"]);
  });
});
