/**
 * Per-file interface isolation (window/isolation.ts, docs/deviations.md "Interface objects are
 * shared by every test file in a worker"). Not a spec algorithm: environments snapshot the
 * shared interface objects (https://webidl.spec.whatwg.org/#es-interfaces) once and undo test
 * files' patches at teardown.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { createWindow } from "@ctrl/dom";
import { captureInterfaceBaseline, restoreInterfaces } from "@ctrl/dom/internal";

describe("restoreInterfaces", () => {
  test("keeps the index getters collections grow on demand (downstream/sentry TRIAGE #1)", () => {
    captureInterfaceBaseline();
    const file = () => {
      const window = createWindow();
      const div = window.document.createElement("div");
      // More children than the initial index-getter bound (32): the table grows after the baseline.
      div.innerHTML = Array.from({ length: 40 }, (_, i) => `<span>${i}</span>`).join("");
      const seen = [
        div.children[0]?.textContent,
        div.children[39]?.textContent,
        div.getElementsByTagName("span")[39]?.textContent,
      ];
      window.close();
      restoreInterfaces();
      return seen;
    };
    expect([file(), file(), file()]).toEqual([
      ["0", "39", "39"],
      ["0", "39", "39"],
      ["0", "39", "39"],
    ]);
  });

  test("still undoes a test file's own patches", () => {
    captureInterfaceBaseline();
    const window = createWindow();
    const HTMLElement = (window as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement;
    HTMLElement.prototype.scrollIntoViewPatched = () => {};
    window.close();
    restoreInterfaces();
    expect("scrollIntoViewPatched" in HTMLElement.prototype).toBe(false);
  });

  test("restores removed and reordered keys even when the own-key count is unchanged", () => {
    captureInterfaceBaseline();
    const window = createWindow();
    const HTMLElement = (window as unknown as { HTMLElement: { prototype: Record<PropertyKey, unknown> } }).HTMLElement;
    const proto = HTMLElement.prototype;
    const focus = Object.getOwnPropertyDescriptor(proto, "focus")!;
    const hidden = Object.getOwnPropertyDescriptor(proto, "hidden")!;
    const added = Symbol("added by a test file");
    const count = Reflect.ownKeys(proto).length;
    delete proto.focus;
    Object.defineProperty(proto, "focus", { ...focus, value: () => {} });
    delete proto.hidden;
    proto[added] = () => {};
    expect(Reflect.ownKeys(proto)).toHaveLength(count);
    window.close();
    restoreInterfaces();
    expect(Object.getOwnPropertyDescriptor(proto, "focus")).toEqual(focus);
    expect(Object.getOwnPropertyDescriptor(proto, "hidden")).toEqual(hidden);
    expect(Object.hasOwn(proto, added)).toBe(false);
    expect(restoreInterfaces()).toBe(0);
  });

  test("definitions made through a guarded realm stay configurable, so they are undone (downstream/react-aria TRIAGE)", () => {
    // A broken guard could leave non-configurable properties on the shared prototypes.
    const domUrl = new URL("../../src/index.ts", import.meta.url).href;
    const internalUrl = new URL("../../src/internal.ts", import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      import { constants, createContext } from "node:vm";
      const { createWindow } = await import(${JSON.stringify(domUrl)});
      const { captureInterfaceBaseline, guardInterfaceDefinitions, restoreInterfaces } =
        await import(${JSON.stringify(internalUrl)});

      captureInterfaceBaseline();
      const realm = createContext(constants.DONT_CONTEXTIFY);
      guardInterfaceDefinitions(realm);
      const window = createWindow();
      const { ShadowRoot, Element } = window;
      const patches = [
        [ShadowRoot.prototype, "outerHTML"],
        [Element.prototype, "patchedOne"],
        [Element.prototype, "patchedTwo"],
      ];
      try {
        // shadow-dom-testing-library: Object.defineProperties without configurable.
        realm.Object.defineProperties(ShadowRoot.prototype, { outerHTML: { get: () => "patched" } });
        realm.Object.defineProperty(Element.prototype, "patchedOne", { value: 1 });
        realm.Reflect.defineProperty(Element.prototype, "patchedTwo", { value: 2 });
        for (const [prototype, key] of patches) {
          assert.equal(Object.getOwnPropertyDescriptor(prototype, key)?.configurable, true, key);
        }
        const plain = realm.Object.defineProperty({}, "x", { value: 1 });
        assert.equal(Object.getOwnPropertyDescriptor(plain, "x").configurable, false);
      } finally {
        window.close();
        restoreInterfaces();
      }
      for (const [prototype, key] of patches) {
        assert.equal(key in prototype, false, key);
      }
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 4_000 });
  });

  test("guarded-realm fast path still detects direct assignment, attribute-only defineProperty edits, and last-key delete+reassign", () => {
    const domUrl = new URL("../../src/index.ts", import.meta.url).href;
    const internalUrl = new URL("../../src/internal.ts", import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      import { constants, createContext } from "node:vm";
      const { createWindow, installGlobals } = await import(${JSON.stringify(domUrl)});
      const { captureInterfaceBaseline, guardInterfaceDefinitions, restoreInterfaces } =
        await import(${JSON.stringify(internalUrl)});

      captureInterfaceBaseline();
      const realm = createContext(constants.DONT_CONTEXTIFY);
      guardInterfaceDefinitions(realm);
      const window = createWindow();
      const { HTMLElement, CharacterData, Range, Attr, Node } = window;
      const origFocus = HTMLElement.prototype.focus;
      const origClickDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click");
      // Pick a prototype whose last string key is an accessor so delete+reassign preserves key order
      // while turning the accessor into a data property.
      let accProto = null;
      let lastKey = "";
      let origLastDesc = null;
      for (const p of [Attr.prototype, Range.prototype, CharacterData.prototype, HTMLElement.prototype]) {
        const strKeys = Reflect.ownKeys(p).filter((k) => typeof k === "string");
        const k = strKeys[strKeys.length - 1];
        const d = Object.getOwnPropertyDescriptor(p, k);
        if (d?.configurable && d.get !== undefined) {
          accProto = p;
          lastKey = k;
          origLastDesc = d;
          break;
        }
      }
      assert.ok(accProto !== null, "expected a prototype whose last string key is a configurable accessor");
      try {
        // 1. Direct assignment without defineProperty
        HTMLElement.prototype.focus = () => "patched";
        // 2. Attribute-only change via guarded Object.defineProperty (same value)
        realm.Object.defineProperty(HTMLElement.prototype, "click", { ...origClickDesc, enumerable: !origClickDesc.enumerable });
        // 3. Delete + reassign the very last string key (preserves key order while replacing accessor with data)
        const keysBefore = Reflect.ownKeys(accProto);
        delete accProto[lastKey];
        accProto[lastKey] = "replaced";
        assert.deepEqual(Reflect.ownKeys(accProto), keysBefore);
        assert.equal(Object.getOwnPropertyDescriptor(accProto, lastKey).get, undefined);
        // 4. Shared Window attribute descriptors still isolate concurrent host objects
        const hostA = { Object, console };
        const hostB = { Object, console };
        const wA = createWindow({ url: "https://a.example/" });
        const wB = createWindow({ url: "https://b.example/" });
        wA.innerWidth = 320;
        wB.innerWidth = 1440;
        const uA = installGlobals(wA, hostA);
        const uB = installGlobals(wB, hostB);
        assert.equal(hostA.innerWidth, 320);
        assert.equal(hostB.innerWidth, 1440);
        assert.equal(hostA.location.href, "https://a.example/");
        assert.equal(hostB.location.href, "https://b.example/");
        wA.close();
        wB.close();
        uB();
        uA();
      } finally {
        window.close();
        const restored = restoreInterfaces();
        assert.ok(restored >= 2);
      }
      assert.equal(HTMLElement.prototype.focus, origFocus);
      assert.deepEqual(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click"), origClickDesc);
      assert.deepEqual(Object.getOwnPropertyDescriptor(accProto, lastKey), origLastDesc);
      assert.equal(restoreInterfaces(), 0);
      assert.ok(Node);
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 4_000 });
  });
});
