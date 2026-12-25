/**
 * DOM ordered sets — https://dom.spec.whatwg.org/#concept-dtl-tokens
 * DOM adoption and cloning — https://dom.spec.whatwg.org/#concept-node-adopt and https://dom.spec.whatwg.org/#concept-node-clone
 * CSS Cascade 5 inheritance — https://drafts.csswg.org/css-cascade-5/#inheriting
 * HTML update a style block — https://html.spec.whatwg.org/#update-a-style-block
 * CSS Syntax 3 consume comments — https://drafts.csswg.org/css-syntax-3/#consume-comments
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { createWindow } from "@ctrl/dom";
import { $impl, classTokens } from "@ctrl/dom/internal";
import { Bucket } from "../../src/css/cascade.ts";
import { inlineStyleCount } from "../../src/css/inline-count.ts";
import { $disabledFieldsetSeen } from "../../src/keys.ts";
import { makeCtrlDomWindow, makeJsdomWindow, type AnyWindow } from "../../../../tests/compat/src/harness.ts";

const hidden = "visibility:hidden;pointer-events:none";
const transfer = {
  adopt: (doc: AnyWindow, node: AnyWindow) => doc.adoptNode(node),
  import: (doc: AnyWindow, node: AnyWindow) => doc.importNode(node, true),
};

describe("adopt and clone — https://dom.spec.whatwg.org/#concept-node-adopt and https://dom.spec.whatwg.org/#concept-node-clone", () => {
  test.each([
    ["adopt", "", 0],
    ["import", "", 1],
    ["adopt", `<style>.unused{${hidden}}</style>`, 0],
    ["import", `<style>.unused{${hidden}}</style>`, 1],
  ] as const)("%s preserves inherited inline styles in a document with %j", (op, sheet, sourceCount) => {
    const body = `<fieldset class=f><div style="${hidden}"><button>Go</button></div></fieldset><fieldset disabled></fieldset>`;
    function read(source: AnyWindow, destination: AnyWindow) {
      const node = transfer[op](destination.document, source.document.querySelector(".f"));
      destination.document.body.append(node);
      const cs = destination.getComputedStyle(node.querySelector("button"));
      return [cs.visibility, cs.pointerEvents];
    }
    const source = makeCtrlDomWindow(body);
    const destination = makeCtrlDomWindow(sheet);
    const jsSource = makeJsdomWindow(body);
    const jsDestination = makeJsdomWindow(sheet);
    const values = read(source, destination);
    expect(values).toEqual(read(jsSource, jsDestination));
    expect(values).toEqual(["hidden", "none"]);
    expect([inlineStyleCount(source.document), inlineStyleCount(destination.document)]).toEqual([sourceCount, 1]);
    expect(destination.document[$disabledFieldsetSeen]).toBe(false);
    for (const window of [source, destination, jsSource, jsDestination]) window.close();
  });

  test("adopting or reparenting a child releases its former inheritance parent before another style read", () => {
    const fixture = fileURLToPath(new URL("./fixtures/style-parent-gc.ts", import.meta.url));
    const output = execFileSync(process.execPath, ["--expose-gc", fixture], { encoding: "utf8" });
    expect(JSON.parse(output)).toEqual({
      oldDocument: false,
      adoptedParent: false,
      detachedParent: false,
      children: 2,
    });
  });
});

describe("inheritance — https://drafts.csswg.org/css-cascade-5/#inheriting", () => {
  test("reading a custom property before an inherited color preserves the dependency on ancestor focus", () => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make(`<style>#a{color:rgb(1, 2, 3)} #a:focus{color:rgb(4, 5, 6)} #p{--own:1}</style>
        <div id=a tabindex=0><div id=p><span id=x></span></div></div>`);
      const x = w.document.getElementById("x");
      const p = w.document.getElementById("p");
      const a = w.document.getElementById("a");
      const before = [
        w.getComputedStyle(x).getPropertyValue("--own"),
        w.getComputedStyle(p).color,
        w.getComputedStyle(x).color,
      ];
      a.focus();
      const result = [...before, w.getComputedStyle(x).color, w.getComputedStyle(p).color];
      w.close();
      return result;
    }
    expect(read(makeCtrlDomWindow)).toEqual(read(makeJsdomWindow));
  });
});

describe("update a style block — https://html.spec.whatwg.org/#update-a-style-block", () => {
  test("appending to a disabled sheet installs a fresh enabled sheet", () => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make("<style>#x{opacity:.1}</style><div id=x></div>");
      const style = w.document.querySelector("style");
      style.disabled = true;
      style.append("#x{opacity:.8}");
      const result = [style.disabled, w.getComputedStyle(w.document.getElementById("x")).opacity];
      w.close();
      return result;
    }
    expect(read(makeCtrlDomWindow)).toEqual(read(makeJsdomWindow));
  });

  test("disabling a sheet whose text just changed lasts until the text changes again", () => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make("<style>#x{opacity:.1}</style><div id=x></div>");
      const style = w.document.querySelector("style");
      const opacity = () => w.getComputedStyle(w.document.getElementById("x")).opacity;
      const seen = [opacity()];
      style.prepend("#x{opacity:.8!important}");
      seen.push(style.disabled);
      style.disabled = true;
      seen.push(style.disabled, opacity(), style.sheet.cssRules.length);
      style.prepend("#x{opacity:.4}");
      seen.push(style.disabled, opacity());
      style.disabled = true;
      style.prepend("#x{opacity:.5}");
      style.prepend("#x{opacity:.6}");
      seen.push(style.disabled, opacity(), style.sheet.cssRules.length);
      w.close();
      return seen;
    }
    expect(read(makeCtrlDomWindow)).toEqual(read(makeJsdomWindow));
  });

  test.each([
    ["style.sheet", (w: AnyWindow) => w.document.querySelector("style").sheet],
    ["document.styleSheets", (w: AnyWindow) => w.document.styleSheets[0]],
  ])("a sheet read through %s keeps its rules, detached, when an insert replaces it", (_name, sheetOf) => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make("<style>.a{}</style>");
      const style = w.document.querySelector("style");
      style.prepend(".b{}");
      const first = sheetOf(w);
      style.prepend(".c{}");
      const second = sheetOf(w);
      const result = [
        second === first,
        [first.ownerNode, Array.from(first.cssRules, (r: AnyWindow) => r.selectorText)],
        [second.ownerNode === style, Array.from(second.cssRules, (r: AnyWindow) => r.selectorText)],
        w.document.styleSheets.length,
        sheetOf(w) === second,
      ];
      w.close();
      return result;
    }
    const result = read(makeCtrlDomWindow);
    expect(result).toEqual(read(makeJsdomWindow));
    expect(result).toEqual([false, [null, [".b", ".a"]], [true, [".c", ".b", ".a"]], 1, true]);
  });

  test("a held document.styleSheets lists the new sheet with its rules after every insert", () => {
    const w = makeCtrlDomWindow("<style>.a{}</style>");
    const style = w.document.querySelector("style");
    const list = w.document.styleSheets;
    style.prepend(".b{}");
    style.prepend(".c{}");
    expect(list[0]).toBe(style.sheet);
    expect(Array.from(list[0].cssRules, (r: AnyWindow) => r.selectorText)).toEqual([".c", ".b", ".a"]);
    w.close();
  });

  test("an insert keeps @import, @namespace and @layer order as the whole text gives it", () => {
    const w = makeCtrlDomWindow("<style>@layer a{#x{opacity:.1}}</style><div id=x></div>");
    const style = w.document.querySelector("style");
    const opacity = () => w.getComputedStyle(w.document.getElementById("x")).opacity;
    style.append("@layer b{#x{opacity:.2}}");
    expect(opacity()).toBe("0.2");
    style.prepend("@layer b,a;");
    expect(opacity()).toBe("0.1");
    style.prepend("@import 'x.css';@namespace svg url(http://www.w3.org/2000/svg);");
    expect(Array.from(style.sheet.cssRules, (r: AnyWindow) => r.constructor.name)).toEqual([
      "CSSImportRule",
      "CSSNamespaceRule",
      "CSSLayerStatementRule",
      "CSSLayerBlockRule",
      "CSSLayerBlockRule",
    ]);
    w.close();
  });

  test("a detached sheet has the title its element had when the text last changed", () => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make("<style title=a>.a{}</style>");
      const style = w.document.querySelector("style");
      style.title = "b";
      style.prepend(".b{}");
      style.title = "c";
      style.prepend(".c{}");
      style.title = "d";
      const { sheet } = style;
      style.remove();
      const result = [sheet.title, sheet.ownerNode, sheet.cssRules.length];
      w.close();
      return result;
    }
    const result = read(makeCtrlDomWindow);
    expect(result).toEqual(read(makeJsdomWindow));
    expect(result).toEqual(["c", null, 3]);
  });

  test("seeded edits, title and disabled changes and reads of the sheet match jsdom step by step", () => {
    type Step = (w: AnyWindow, style: AnyWindow, rule: string, pick: (n: number) => number) => unknown;
    const names = (sheet: AnyWindow) => Array.from(sheet.cssRules, (r: AnyWindow) => r.selectorText);
    const insert: Step = (w, style, rule, pick) =>
      void style.insertBefore(w.document.createTextNode(rule), style.childNodes[pick(style.childNodes.length + 1)]);
    const steps: readonly Step[] = [
      insert,
      insert,
      insert,
      (_w, style, rule) => void style.append(rule),
      (_w, style, _rule, pick) => void style.childNodes[pick(style.childNodes.length)]?.remove(),
      (_w, style, rule) => void style.firstChild?.appendData(rule),
      (_w, style, rule) => void style.setAttribute("title", rule.slice(0, 4)),
      (_w, style) => void (style.disabled = true),
      (_w, style) => style.disabled,
      (w, style) => void w.document.body.append(style),
      (w) => w.getComputedStyle(w.document.querySelector("p")).color,
      (_w, style) => [style.sheet.disabled, names(style.sheet)],
    ];
    function run(make: typeof makeCtrlDomWindow, seed: number) {
      let state = seed;
      const pick = (n: number) => (state = (Math.imul(state, 48271) >>> 0) % 2147483647) % n;
      const w = make("<style>p{color:rgb(0, 0, 1)}</style><p class='c0 c1 c2'></p>");
      const style = w.document.querySelector("style");
      const held = new Set<AnyWindow>([style.sheet]);
      const log: unknown[] = [];
      for (let i = 0; i < 60; i++) {
        const rule = `.c${pick(4)}{color:rgb(0, 1, ${i})}`;
        log.push(steps[pick(steps.length)](w, style, rule, pick));
      }
      held.add(style.sheet);
      style.remove();
      for (const sheet of held) log.push([sheet.title, sheet.ownerNode, names(sheet)]);
      w.close();
      return log;
    }
    const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
    expect(seeds.map((seed) => run(makeCtrlDomWindow, seed))).toEqual(seeds.map((seed) => run(makeJsdomWindow, seed)));
  });

  test("reading rules late gives what reading them at once gives, and changes nothing a document can tell", () => {
    const css = `@import "x.css"; @namespace svg url(http://www.w3.org/2000/svg); @layer b, a;
      @property --p { syntax: "<color>"; inherits: false; initial-value: red }
      @supports (display: grid) { p { width: 1px } } @supports (display: nope) { p { width: 2px } }
      @media (min-width: 900px) { p { height: 3px } } @container (min-width: 900px) { p { margin-left: 4px } }
      @layer a { p { color: rgb(1, 2, 3) } } @layer b { p { color: rgb(3, 2, 1) } }
      @font-face { font-family: f; src: url(f.woff) } @keyframes k { from { top: 0 } }
      svg|p, p::nope { left: 1px } p:is(.x, :nope) { top: 1px } } p { --p: 1px; right: 5px } p { bottom: 1px`;
    function read(touch: (style: AnyWindow) => unknown) {
      const w = makeCtrlDomWindow("<style></style><p class=x></p>");
      const { document } = w;
      const style = document.querySelector("style");
      style.prepend(css);
      const observer = new w.MutationObserver(() => {});
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      touch(style);
      const computed = w.getComputedStyle(document.querySelector("p"));
      const values = ["width", "height", "margin-left", "color", "left", "top", "right", "bottom", "--p"].map((p) =>
        computed.getPropertyValue(p),
      );
      const rules = Array.from(style.sheet.cssRules, (r: AnyWindow) => [r.constructor.name, r.cssText]);
      expect(observer.takeRecords()).toEqual([]);
      w.close();
      return { values, rules };
    }
    const late = read(() => {});
    expect(late).toEqual(read((style) => style.sheet.cssRules));
    expect(late.rules.length).toBeGreaterThan(12);
    expect(late.values.slice(0, 4)).toEqual(["1px", "3px", "4px", "rgb(1, 2, 3)"]);
  });

  test("a style element moved, removed or retyped before anything read its new text applies where it is", () => {
    const w = makeCtrlDomWindow("<style>#x{opacity:.1}</style><div id=x></div><div id=host></div>");
    const { document } = w;
    const style = document.querySelector("style");
    const x = document.getElementById("x");
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = "<p></p>";
    const read = () => [w.getComputedStyle(x).opacity, w.getComputedStyle(root.firstChild).opacity];
    expect(read()).toEqual(["0.1", "1"]);
    style.prepend("p{opacity:.3}");
    root.append(style);
    expect(read()).toEqual(["1", "0.3"]);
    style.prepend("p{opacity:.4!important}");
    expect(read()).toEqual(["1", "0.4"]);
    style.prepend("p{opacity:.5!important}");
    style.remove();
    expect(read()).toEqual(["1", "1"]);
    document.head.append(style);
    style.prepend("#x{opacity:.6!important}");
    style.media = "print";
    expect(read()).toEqual(["1", "1"]);
    style.prepend("#x{opacity:.7!important}");
    style.media = "";
    expect(read()).toEqual(["0.6", "1"]);
    style.prepend("#x{opacity:.8}");
    style.type = "text/plain";
    expect(read()).toEqual(["1", "1"]);
    w.close();
  });

  test.each([
    ["read before", (style: AnyWindow) => style.sheet],
    ["still unread", () => {}],
  ])("moveBefore() gives a style element's sheet, %s, its new place in tree order", (_name, touch) => {
    const w = makeCtrlDomWindow();
    const { document } = w;
    document.head.innerHTML = "<style id=a></style><style id=b></style><style id=c></style>";
    document.body.innerHTML = "<p id=x></p><div id=host></div>";
    const [a, b, c] = document.head.children;
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = "<p></p>";
    const read = () => [
      w.getComputedStyle(document.getElementById("x")).opacity,
      w.getComputedStyle(root.firstChild).opacity,
    ];
    for (const [style, opacity] of [
      [a, 0.1],
      [b, 0.2],
      [c, 0.3],
    ])
      style.prepend(`p{opacity:${opacity}}`);
    touch(a);
    document.head.moveBefore(a, null);
    expect(read()).toEqual(["0.1", "1"]);
    b.prepend("i{}");
    touch(b);
    document.head.moveBefore(b, null);
    b.prepend("i{}");
    expect(read()).toEqual(["0.2", "1"]);
    b.prepend("i{}");
    touch(b);
    root.moveBefore(b, null);
    expect(read()).toEqual(["0.1", "0.2"]);
    document.body.moveBefore(document.head, null);
    expect(Array.from(document.styleSheets, (sheet: AnyWindow) => sheet.ownerNode.id)).toEqual(["c", "a"]);
    w.close();
  });

  test("a layout with no style read before it uses rules inserted just before", () => {
    const w: AnyWindow = createWindow({ html: "<style></style><div></div>", layout: "lite" });
    const div = w.document.querySelector("div");
    const style = w.document.querySelector("style");
    style.prepend("div{width:50px}");
    expect(div.offsetWidth).toBe(50);
    style.prepend("div{width:70px!important}");
    expect(div.offsetWidth).toBe(70);
    w.close();
  });

  test("appending after a style read refreshes the detached sheet title", () => {
    const w = makeCtrlDomWindow("<style title=first>p{opacity:.1}</style><p></p>");
    const style = w.document.querySelector("style");
    expect(w.getComputedStyle(w.document.querySelector("p")).opacity).toBe("0.1");
    style.title = "second";
    style.append("p{opacity:.2}");
    style.title = "third";
    const { sheet } = style;
    style.remove();
    expect(sheet.title).toBe("second");
    expect(sheet.cssRules).toHaveLength(2);
    w.close();
  });

  test("extending a sheet with repeated keys copies each existing bucket at most once", () => {
    const w = makeCtrlDomWindow("<style>.x{opacity:.1}.x{opacity:.2}</style><i class=x></i>");
    const el = w.document.querySelector("i");
    const style = w.document.querySelector("style");
    expect(w.getComputedStyle(el).opacity).toBe("0.2");
    using push = vi.spyOn(Bucket.prototype, "push");
    const count = 40;
    const appended = ".x{opacity:.8}".repeat(count);
    const oracle = makeJsdomWindow(`<style>.x{opacity:.1}.x{opacity:.2}${appended}</style><i class=x></i>`);
    style.append(appended);
    expect(w.getComputedStyle(el).opacity).toBe(oracle.getComputedStyle(oracle.document.querySelector("i")).opacity);
    oracle.close();
    expect(w.getComputedStyle(el).opacity).toBe("0.8");
    // One insertion per new rule in each of main and opacity, plus the two old main entries.
    expect(push.mock.calls.length).toBeLessThanOrEqual(2 * count + 2);
    w.close();
  });
});

describe("consume comments — https://drafts.csswg.org/css-syntax-3/#consume-comments", () => {
  test("an overlapping slash cannot close the comment at an append boundary", () => {
    function read(make: typeof makeCtrlDomWindow) {
      const w = make("<style>#x{opacity:.1}/*/</style><div id=x></div>");
      const x = w.document.getElementById("x");
      const style = w.document.querySelector("style");
      const before = w.getComputedStyle(x).opacity;
      style.append("#x{opacity:.8}");
      const result = [before, w.getComputedStyle(x).opacity, style.sheet.cssRules.length];
      w.close();
      return result;
    }
    expect(read(makeCtrlDomWindow)).toEqual(read(makeJsdomWindow));
  });
});

describe("ordered set of tokens — https://dom.spec.whatwg.org/#concept-dtl-tokens", () => {
  test("sorting a mutable class token snapshot preserves class order in both documents", () => {
    const a = makeCtrlDomWindow('<i class="z a"></i>');
    const b = makeCtrlDomWindow('<i class="z a"></i>');
    const first = a.document.querySelector("i");
    const second = b.document.querySelector("i");
    classTokens(first[$impl]).sort();
    expect([first.classList.item(0), second.classList.item(0)]).toEqual(["z", "z"]);
    a.close();
    b.close();
  });
});
