/**
 * Shadow roots that adopt the same constructed sheets use one rule index (packages/dom/src/css/
 * stylesheets.ts AdoptedList, `ruleIndexFor` in cascade.ts). Sharing it must not show: every root
 * is compared with one built on its own in another window, from sheets nothing else adopts.
 *
 * Specs:
 *   CSSOM: adoptedStyleSheets: https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets
 *   CSSOM: CSSStyleSheet: https://drafts.csswg.org/cssom/#the-cssstylesheet-interface
 *   CSS Scoping 1: :host: https://drafts.csswg.org/css-scoping-1/#host-selector
 *   DOM: adopt: https://dom.spec.whatwg.org/#concept-node-adopt
 */
import { describe, expect, test } from "vitest";
import { createWindow } from "@ctrl/dom";
import { getRoles } from "../../src/aria/index.ts";
import { isDisplayNone, isVisibilityHidden } from "../../src/css/internal.ts";
import { rootStylesFor } from "../../src/css/stylesheets.ts";
import { $impl } from "../../src/keys.ts";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

const SHADOW = '<div class="w"><button class="b">b</button></div><p class="p">p</p>';
const PROPERTIES = ["display", "visibility", "color", "opacity", "padding-left"];

function sheetOf(window: Any, css: string, options?: object): Any {
  const sheet = new window.CSSStyleSheet(options);
  sheet.replaceSync(css);
  return sheet;
}

function mount(window: Any, sheets: Any[]): Any {
  const host = window.document.body.appendChild(window.document.createElement("section"));
  host.setAttribute("role", "button");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = SHADOW;
  root.adoptedStyleSheets = sheets;
  return host;
}

const indexOf = (host: Any): unknown => rootStylesFor(host.shadowRoot[$impl], false)!.index;
const button = (host: Any): Any => host.shadowRoot.querySelector(".b");

/** What the host's sheets decide: its own styles through :host, its tree's, and what is exposed. */
function snapshot(window: Any, host: Any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const el of [host, ...host.shadowRoot.querySelectorAll(".w, .b, .p")]) {
    const style = window.getComputedStyle(el);
    out[el.localName] = PROPERTIES.map((p) => style.getPropertyValue(p)).join(" ");
    out[`${el.localName} hidden`] = [isDisplayNone(el[$impl]), isVisibilityHidden(el[$impl])];
  }
  out.before = window.getComputedStyle(button(host), "::before").content;
  // Queries by role need a window, so they leave out hosts in the other documents.
  out.exposed = (getRoles(window.document.body).button ?? []).includes(host);
  return out;
}

describe("which roots share an index: https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets", () => {
  test("roots with the same adopted sheets in the same order do", () => {
    const window: Any = createWindow();
    const a = sheetOf(window, ".b { color: red }");
    const b = sheetOf(window, ".b { color: blue }");
    const hosts = [mount(window, [a, b]), mount(window, [a, b]), mount(window, [a, b])];
    expect(hosts.map((h) => window.getComputedStyle(button(h)).color)).toEqual(["blue", "blue", "blue"]);
    expect(new Set(hosts.map(indexOf)).size).toBe(1);
    const reversed = mount(window, [b, a]);
    const prefix = mount(window, [a]);
    const repeated = mount(window, [a, b, a]);
    const others = [reversed, prefix, repeated];
    expect(others.map((h) => window.getComputedStyle(button(h)).color)).toEqual(["red", "red", "red"]);
    expect(new Set([hosts[0], ...others].map(indexOf)).size).toBe(4);
  });

  test("roots with a <style> of their own do not", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const plain = mount(window, [sheet]);
    const styled = mount(window, [sheet]);
    styled.shadowRoot.append(window.document.createElement("style"));
    styled.shadowRoot.lastChild.textContent = ".b { padding-left: 4px }";
    expect(window.getComputedStyle(button(plain)).paddingLeft).not.toBe("4px");
    expect(window.getComputedStyle(button(styled)).paddingLeft).toBe("4px");
    expect(indexOf(styled)).not.toBe(indexOf(plain));
  });

  test("roots in different documents do not: template contents carry their sheets", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, "@media (max-width: 500px) { .b { color: red } } .p { color: blue }");
    const inPage = mount(window, [sheet]);
    const inTemplate = mount(window, [sheet]);
    const template = window.document.createElement("template");
    template.content.append(inTemplate);
    window.innerWidth = 400;
    expect(window.getComputedStyle(button(inPage)).color).toBe("red");
    expect(window.getComputedStyle(button(inTemplate)).color).not.toBe("red");
    expect(indexOf(inTemplate)).not.toBe(indexOf(inPage));
  });

  test("an instance nested in another instance's tree matches :host against its own host", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ":host([data-on]) .b { color: red } :host([data-on]) { padding-left: 2px }");
    const outer = mount(window, [sheet]);
    const inner = mount(window, [sheet]);
    outer.shadowRoot.firstChild.append(inner);
    inner.setAttribute("data-on", "");
    const read = () => [outer, inner].map((h) => [h, button(h)].map((el) => window.getComputedStyle(el)));
    const [[outerHost, outerButton], [innerHost, innerButton]] = read();
    expect(indexOf(inner)).toBe(indexOf(outer));
    expect([outerHost.paddingLeft, innerHost.paddingLeft]).toEqual(["0px", "2px"]);
    expect(outerButton.color).not.toBe("red");
    expect(innerButton.color).toBe("red");
  });
});

describe("a root that changes its list leaves the others alone: https://drafts.csswg.org/cssom/#dom-documentorshadowroot-adoptedstylesheets", () => {
  test.each<[string, (root: Any, extra: Any) => void, string]>([
    ["replaces the list", (root, extra) => (root.adoptedStyleSheets = [extra]), "blue"],
    ["pushes a sheet", (root, extra) => root.adoptedStyleSheets.push(extra), "blue"],
    ["writes past the end", (root, extra) => (root.adoptedStyleSheets[1] = extra), "blue"],
    ["skips an index", (root, extra) => (root.adoptedStyleSheets[2] = extra), "blue"],
    ["puts a sheet first", (root, extra) => root.adoptedStyleSheets.unshift(extra), "red"],
    [
      "gains a <style>",
      (root) => {
        const style = root.ownerDocument.createElement("style");
        style.textContent = ".b { color: blue !important }";
        root.append(style);
      },
      "blue",
    ],
  ])("one %s", (_what, change, expected) => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const extra = sheetOf(window, ".b { color: blue }");
    const hosts = [mount(window, [sheet]), mount(window, [sheet]), mount(window, [sheet])];
    const colors = () => hosts.map((h) => window.getComputedStyle(button(h)).color);
    expect(colors()).toEqual(["red", "red", "red"]);
    change(hosts[1].shadowRoot, extra);
    // The unchanged roots are read first: they bring the index they share up to date.
    expect(window.getComputedStyle(button(hosts[0])).color).toBe("red");
    expect(window.getComputedStyle(button(hosts[1])).color).toBe(expected);
    expect(colors()).toEqual(["red", expected, "red"]);
    expect(indexOf(hosts[2])).toBe(indexOf(hosts[0]));
  });

  // Every setter and trap also discards the index, to release its rules. The styles must not depend on that.
  test.each<[string, (adopted: Any[]) => void, string]>([
    ["reordered", (adopted) => adopted.reverse(), "red"],
    ["shortened", (adopted) => (adopted.length = 1), "red"],
    ["lengthened", (adopted) => adopted.push(adopted[0]), "red"],
  ])("a list %s behind the setters' back is still noticed", (_what, change, expected) => {
    const window: Any = createWindow();
    const sheets = [sheetOf(window, ".b { color: red }"), sheetOf(window, ".b { color: blue }")];
    const hosts = [mount(window, sheets), mount(window, sheets)];
    const colors = () => hosts.map((h) => window.getComputedStyle(button(h)).color);
    expect(colors()).toEqual(["blue", "blue"]);
    change(rootStylesFor(hosts[1].shadowRoot[$impl], false)!.adopted);
    // Elsewhere, and without a new style version: only the records are recomputed.
    window.document.body.className = "changed";
    expect(colors()).toEqual(["blue", expected]);
  });

  test("a list with a gap keeps an index of its own", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const host = mount(window, [sheet, sheet, sheet]);
    delete host.shadowRoot.adoptedStyleSheets[1];
    expect(window.getComputedStyle(button(host)).color).toBe("red");
    const index = indexOf(host);
    window.document.body.className = "changed";
    expect(window.getComputedStyle(button(host)).color).toBe("red");
    expect(indexOf(host)).toBe(index);
  });

  test("a root that joined after another pushed a sheet does not hide the push", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const first = mount(window, [sheet]);
    expect(window.getComputedStyle(button(first)).color).toBe("red");
    first.shadowRoot.adoptedStyleSheets.push(sheetOf(window, ".b { color: blue }"));
    const second = mount(window, [sheet]);
    expect(window.getComputedStyle(button(second)).color).toBe("red");
    expect(window.getComputedStyle(button(first)).color).toBe("blue");
  });

  test("attribute dependencies last while any root uses the index", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b[aria-pressed=true] { display: none }");
    const [first, second] = [mount(window, [sheet]), mount(window, [sheet])];
    const display = (host: Any) => window.getComputedStyle(button(host)).display;
    expect([display(first), display(second)]).toEqual(["inline-block", "inline-block"]);
    first.shadowRoot.adoptedStyleSheets = [];
    expect(display(second)).toBe("inline-block");
    button(second).setAttribute("aria-pressed", "true");
    expect(display(second)).toBe("none");
  });
});

describe("an index that could not be brought up to date is given up by every root: https://drafts.csswg.org/cssom/#dom-cssstylesheet-insertrule", () => {
  test("a root that still holds it takes the new one, not an extension of the old one", () => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const [first, second] = [mount(window, [sheet]), mount(window, [sheet])];
    const color = (host: Any) => window.getComputedStyle(button(host)).color;
    expect([color(first), color(second)]).toEqual(["red", "red"]);
    const old = indexOf(second) as Any;
    sheet.insertRule("@layer x { .b { color: green } }", 1);
    sheet.insertRule(".b { color: blue }", 2);
    expect(color(first)).toBe("blue");
    expect(indexOf(second)).toBe(old);
    expect(old.builder).toBe(null);
    sheet.insertRule(".b { color: navy }", 3);
    expect([color(second), color(first)]).toEqual(["navy", "navy"]);
    expect(indexOf(second)).not.toBe(old);
    expect(indexOf(second)).toBe(indexOf(first));
  });
});

describe("changes to a shared sheet reach every root: https://drafts.csswg.org/cssom/#the-cssstylesheet-interface", () => {
  test.each<[string, (sheet: Any) => void, string]>([
    ["insertRule at the end", (s) => s.insertRule(".b { color: blue }", 1), "blue"],
    ["insertRule at the start", (s) => s.insertRule(".b { color: blue !important }", 0), "blue"],
    ["deleteRule", (s) => s.deleteRule(0), "rgb(0, 0, 0)"],
    ["replaceSync", (s) => s.replaceSync(".b { color: blue }"), "blue"],
    ["a declaration", (s) => s.cssRules[0].style.setProperty("color", "blue"), "blue"],
    ["selectorText", (s) => (s.cssRules[0].selectorText = ".c"), "rgb(0, 0, 0)"],
    ["disabled", (s) => (s.disabled = true), "rgb(0, 0, 0)"],
    ["media", (s) => (s.media.mediaText = "print"), "rgb(0, 0, 0)"],
  ])("%s", (_what, change, expected) => {
    const window: Any = createWindow();
    const sheet = sheetOf(window, ".b { color: red }");
    const hosts = [mount(window, [sheet]), mount(window, [sheet]), mount(window, [sheet])];
    const colors = () => hosts.map((h) => window.getComputedStyle(button(h)).color);
    expect(colors()).toEqual(["red", "red", "red"]);
    change(sheet);
    expect(colors()).toEqual([expected, expected, expected]);
    expect(new Set(hosts.map(indexOf)).size).toBe(1);
  });
});

describe("random changes: every root looks as if it were alone", () => {
  // A small deterministic generator: the sequence is the same on every run.
  function random(seed: number): (n: number) => number {
    let state = seed;
    return (n) => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
  }

  const RULES = [
    ".b { color: red }",
    ".b { color: blue; padding-left: 3px }",
    "button { display: flex }",
    ":host { display: inline-block }",
    ":host([data-on]) { visibility: hidden }",
    ":host([data-off]) { display: none }",
    ":host([data-on]) .b { color: purple !important }",
    ".b[aria-pressed=true] { display: none }",
    ".w .b { visibility: hidden }",
    ".w > .b::before { content: 'x' }",
    "@layer x { .b { color: green } .p { opacity: 0.5 } }",
    "@layer y, x;",
    "@layer y { .b { color: orange } .p { opacity: 0.25 } }",
    "@layer { .p { color: navy } }",
    "@media (min-width: 500px) { .p { padding-left: 5px } }",
    "@media (max-width: 500px) { .p { display: none } }",
    "@container (min-width: 700px) { .w { padding-left: 7px } }",
    "@scope (.w) { .b { color: pink } }",
  ];
  const STYLES = ["", ".b { color: teal }", "@layer x { .p { color: teal } }", ":host { padding-left: 9px }"];

  interface World {
    window: Any;
    sheets: Any[];
    hosts: Any[];
    /** The page, template contents (its own inert document, sheets carried) and another document (sheets dropped). */
    places: Any[];
  }

  function world(pick: (n: number) => number): World {
    const window: Any = createWindow();
    const text = () => Array.from({ length: 5 }, () => RULES[pick(RULES.length)]).join("\n");
    const sheets = [sheetOf(window, text()), sheetOf(window, text()), sheetOf(window, text())];
    const hosts = Array.from({ length: 6 }, () => mount(window, [sheets[0], sheets[1]]));
    return { window, sheets, hosts, places: placesOf(window) };
  }

  function placesOf(window: Any): Any[] {
    const { document } = window;
    const other = document.implementation.createHTMLDocument("");
    return [document.body, document.createElement("template").content, other.body];
  }

  type Step = (w: World, host: Any, sheet: Any, pick: (n: number) => number) => void;
  /** Sheets can only be adopted in the document they were made in. */
  const adoptInPage = (w: World, host: Any, sheets: Any[]) => {
    w.places[0].append(host);
    host.shadowRoot.adoptedStyleSheets = sheets;
  };
  const STEPS: Step[] = [
    (w, host) => adoptInPage(w, host, [w.sheets[0], w.sheets[1]]),
    (w, host) => adoptInPage(w, host, [w.sheets[0], w.sheets[1]]),
    (w, host, sheet) => adoptInPage(w, host, [w.sheets[0], sheet]),
    (w, host, sheet) => adoptInPage(w, host, [sheet]),
    (_w, host) => (host.shadowRoot.adoptedStyleSheets = []),
    (w, host, sheet) => {
      w.places[0].append(host);
      host.shadowRoot.adoptedStyleSheets.push(sheet);
    },
    (_w, host) => host.shadowRoot.adoptedStyleSheets.pop(),
    (_w, _host, sheet, pick) => sheet.insertRule(RULES[pick(RULES.length)], sheet.cssRules.length),
    (_w, _host, sheet, pick) => sheet.insertRule(RULES[pick(RULES.length)], pick(sheet.cssRules.length)),
    (_w, _host, sheet, pick) => {
      sheet.insertRule(RULES[0], 0);
      sheet.deleteRule(pick(sheet.cssRules.length));
    },
    (_w, _host, sheet, pick) => sheet.replaceSync(RULES[pick(RULES.length)] + RULES[pick(RULES.length)]),
    (_w, _host, sheet) => (sheet.disabled = !sheet.disabled),
    (_w, _host, sheet, pick) => (sheet.media.mediaText = ["", "print", "(min-width: 500px)"][pick(3)]),
    (w, _host, _sheet, pick) => (w.window.innerWidth = [1024, 400, 600][pick(3)]),
    (_w, host, _sheet, pick) => {
      const style = host.ownerDocument.createElement("style");
      style.textContent = STYLES[pick(STYLES.length)];
      host.shadowRoot.append(style);
    },
    (_w, host) => host.shadowRoot.querySelector("style")?.remove(),
    (_w, host) => host.shadowRoot.querySelector("style")?.remove(),
    (w, host, _sheet, pick) => w.places[pick(w.places.length)].append(host),
    (_w, host) => host.toggleAttribute("data-on"),
    (_w, host) => host.toggleAttribute("data-off"),
    (_w, host, _sheet, pick) => button(host).setAttribute("aria-pressed", ["true", "false"][pick(2)]),
  ];

  /** The host as it is now, rebuilt as the only one in `window` from its own copies of its sheets. */
  function alone(w: World, host: Any, window: Any): Record<string, unknown> {
    window.innerWidth = w.window.innerWidth;
    const copies = new Map<Any, Any>();
    for (const sheet of host.shadowRoot.adoptedStyleSheets) {
      const css = [...sheet.cssRules].map((rule: Any) => rule.cssText).join("\n");
      copies.set(sheet, sheetOf(window, css, { media: sheet.media.mediaText, disabled: sheet.disabled }));
    }
    const copy = mount(
      window,
      Array.from(host.shadowRoot.adoptedStyleSheets, (sheet) => copies.get(sheet)),
    );
    for (const { name, value } of host.attributes) copy.setAttribute(name, value);
    copy.shadowRoot.innerHTML = host.shadowRoot.innerHTML;
    placesOf(window)[w.places.indexOf(host.parentNode)].append(copy);
    const result = snapshot(window, copy);
    copy.remove();
    return result;
  }

  test.each([1, 2, 3, 4, 5, 6, 7, 8])("80 changes, seed %i", (seed) => {
    const pick = random(seed);
    const w = world(pick);
    const window = createWindow();
    for (let i = 0; i < 80; i++) {
      const kind = pick(STEPS.length);
      const changed = pick(w.hosts.length);
      STEPS[kind](w, w.hosts[changed], w.sheets[pick(w.sheets.length)], pick);
      // Others first: they may bring the index they shared with it up to date. The rest stay behind.
      for (const read of [pick(w.hosts.length), pick(w.hosts.length), pick(w.hosts.length), changed]) {
        expect(snapshot(w.window, w.hosts[read]), `change ${i} (${STEPS[kind]}), host ${read}`).toEqual(
          alone(w, w.hosts[read], window),
        );
      }
    }
    for (const host of w.hosts) expect(snapshot(w.window, host)).toEqual(alone(w, host, window));
    w.window.close();
    window.close();
  });
});
