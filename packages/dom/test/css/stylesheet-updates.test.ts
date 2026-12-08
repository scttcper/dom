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
