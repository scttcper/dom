/**
 * MutationObserver behaviors that the WPT suite does not pin, plus this implementation's
 * zero-cost bookkeeping.
 *
 * Spec: DOM Standard §4.3 "Mutation observers" — https://dom.spec.whatwg.org/#mutation-observers
 *   - observe(): https://dom.spec.whatwg.org/#dom-mutationobserver-observe
 *   - queueing a mutation record: https://dom.spec.whatwg.org/#queueing-a-mutation-record
 *   - transient registered observers (remove step 16): https://dom.spec.whatwg.org/#concept-node-remove
 *   - notify mutation observers: https://dom.spec.whatwg.org/#notify-mutation-observers
 */
import { beforeEach, describe, expect, test } from "vitest";
import {
  createWindow,
  MutationObserver,
  MutationRecord,
  type Document,
  type Element,
  ErrorEvent,
  type Window,
} from "@ctrl/dom";
import { activeObservers, subtreeObservers } from "../../src/observers/queue.ts";

let window: Window;
let document: Document;

beforeEach(({ onTestFinished }) => {
  window = createWindow();
  document = window.document;
  onTestFinished(() => window.close());
});

describe("observe() option validation — https://dom.spec.whatwg.org/#dom-mutationobserver-observe", () => {
  test("step 3: at least one of childList/attributes/characterData must be true", () => {
    expect(() => new MutationObserver(() => {}).observe(document.body!, {})).toThrow(TypeError);
  });

  test("step 1: attributeFilter implies attributes and limits which attributes are recorded", ({ onTestFinished }) => {
    const el = document.createElement("div");
    const mo = new MutationObserver(() => {});
    onTestFinished(() => mo.disconnect());
    mo.observe(el, { attributeFilter: ["id"] });
    el.id = "x";
    el.className = "y";
    expect(mo.takeRecords().map((r) => r.attributeName)).toEqual(["id"]);
  });

  test("step 1: attributeOldValue implies attributes and records the old value", ({ onTestFinished }) => {
    const el = document.createElement("div");
    el.id = "old";
    const mo = new MutationObserver(() => {});
    onTestFinished(() => mo.disconnect());
    mo.observe(el, { attributeOldValue: true });
    el.id = "new";
    expect(mo.takeRecords().map((r) => [r.type, r.attributeName, r.oldValue])).toEqual([["attributes", "id", "old"]]);
  });

  test("step 2: characterDataOldValue implies characterData and records the old value", ({ onTestFinished }) => {
    const text = document.createTextNode("old");
    const mo = new MutationObserver(() => {});
    onTestFinished(() => mo.disconnect());
    mo.observe(text, { characterDataOldValue: true });
    text.data = "new";
    expect(mo.takeRecords().map((r) => [r.type, r.oldValue])).toEqual([["characterData", "old"]]);
  });

  test.each([
    ["attributeOldValue with attributes false", { attributes: false, attributeOldValue: true }],
    ["attributeFilter with attributes false", { attributes: false, attributeFilter: [] }],
    ["characterDataOldValue with characterData false", { characterData: false, characterDataOldValue: true }],
  ] as const)("steps 4–6: reject %s even with childList enabled", (_name, options) => {
    const mo = new MutationObserver(() => {});
    try {
      expect(() => mo.observe(document.body!, { childList: true, ...options })).toThrow(TypeError);
    } finally {
      mo.disconnect();
    }
  });

  test("MutationRecord is not constructible", () => {
    expect(() => new (MutationRecord as unknown as new () => unknown)()).toThrow(TypeError);
  });
});

describe("delivery — https://dom.spec.whatwg.org/#notify-mutation-observers", () => {
  test("records are delivered once, in a microtask, in mutation order", async () => {
    const calls: string[][] = [];
    const mo = new MutationObserver((records, observer) => {
      expect(observer).toBe(mo);
      calls.push(records.map((r) => r.type));
    });
    const el = document.body!.appendChild(document.createElement("div"));
    mo.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
    el.setAttribute("a", "1");
    const t = el.appendChild(document.createTextNode("x"));
    t.data = "y";
    expect(calls).toEqual([]);
    await Promise.resolve();
    expect(calls).toEqual([["attributes", "childList", "characterData"]]);
    mo.disconnect();
  });

  test("oldValue is recorded only when requested", () => {
    const el = document.createElement("div");
    el.setAttribute("a", "old");
    const withOld = new MutationObserver(() => {});
    const without = new MutationObserver(() => {});
    withOld.observe(el, { attributes: true, attributeOldValue: true });
    without.observe(el, { attributes: true });
    el.setAttribute("a", "new");
    expect(withOld.takeRecords()[0].oldValue).toBe("old");
    expect(without.takeRecords()[0].oldValue).toBeNull();
    withOld.disconnect();
    without.disconnect();
  });

  test("observers are notified in creation order", async () => {
    const order: string[] = [];
    const first = new MutationObserver(() => order.push("first"));
    const second = new MutationObserver(() => order.push("second"));
    const el = document.createElement("div");
    second.observe(el, { attributes: true });
    first.observe(el, { attributes: true });
    el.id = "x";
    await Promise.resolve();
    expect(order).toEqual(["first", "second"]);
    first.disconnect();
    second.disconnect();
  });

  test("an exception in a callback is reported and does not stop other observers", async () => {
    const errors: ErrorEvent[] = [];
    window.addEventListener("error", (event) => {
      errors.push(event as ErrorEvent);
      event.preventDefault();
    });
    const boom = new Error("boom");
    const bad = new MutationObserver(() => {
      throw boom;
    });
    let ran = false;
    const good = new MutationObserver(() => {
      ran = true;
    });
    try {
      const el = document.createElement("div");
      bad.observe(el, { attributes: true });
      good.observe(el, { attributes: true });
      el.id = "x";
      await Promise.resolve();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(ErrorEvent);
      expect(errors[0].error).toBe(boom);
      expect(ran).toBe(true);
    } finally {
      bad.disconnect();
      good.disconnect();
    }
  });
});

describe("transient registered observers — https://dom.spec.whatwg.org/#concept-node-remove", () => {
  test("re-observing one root clears only that root's transient registrations", async () => {
    const first = document.createElement("div");
    const second = document.createElement("div");
    const left = first.appendChild(document.createElement("span"));
    const right = second.appendChild(document.createElement("span"));
    const mo = new MutationObserver(() => {});
    const options = { attributes: true, subtree: true };
    mo.observe(first, options);
    mo.observe(second, options);
    left.remove();
    right.remove();
    mo.observe(first, options);
    left.id = "left";
    right.id = "right";
    expect(mo.takeRecords().map((record) => record.target)).toEqual([right]);
    await Promise.resolve();
    right.id = "after-delivery";
    expect(mo.takeRecords()).toEqual([]);
    mo.disconnect();
  });

  test("a removed subtree keeps reporting to subtree observers until the next delivery", async () => {
    const parent = document.createElement("div");
    const child = parent.appendChild(document.createElement("span"));
    const seen: string[] = [];
    const mo = new MutationObserver((records) => {
      for (const r of records) seen.push(`${r.type}:${(r.target as Element).localName ?? "#text"}`);
    });
    mo.observe(parent, { attributes: true, childList: true, subtree: true });
    child.remove();
    child.setAttribute("x", "1"); // still observed through the transient registration
    await Promise.resolve();
    child.setAttribute("y", "1"); // transient registration is gone after delivery
    await Promise.resolve();
    expect(seen).toEqual(["childList:div", "attributes:span"]);
    mo.disconnect();
  });
});

describe("zero cost when unused (activeObservers guard in observers/queue.ts)", () => {
  test("activeObservers counts observers with registrations and drops back on disconnect", () => {
    const base = activeObservers;
    const mo = new MutationObserver(() => {});
    mo.observe(document.body!, { childList: true });
    mo.observe(document.head!, { childList: true });
    expect(activeObservers).toBe(base + 1);
    mo.disconnect();
    expect(activeObservers).toBe(base);
  });

  test("disconnect() drops pending records", async () => {
    let called = false;
    const mo = new MutationObserver(() => (called = true));
    const el = document.createElement("div");
    mo.observe(el, { attributes: true });
    el.id = "x";
    mo.disconnect();
    await Promise.resolve();
    expect(called).toBe(false);
    expect(mo.takeRecords()).toEqual([]);
  });

  test("subtreeObservers counts subtree registrations across re-observe and disconnect", () => {
    const base = subtreeObservers;
    const mo = new MutationObserver(() => {});
    mo.observe(document.body!, { childList: true });
    expect(subtreeObservers).toBe(base);
    mo.observe(document.body!, { childList: true, subtree: true });
    mo.observe(document.head!, { attributes: true, subtree: true });
    expect(subtreeObservers).toBe(base + 2);
    mo.observe(document.head!, { attributes: true });
    expect(subtreeObservers).toBe(base + 1);
    mo.disconnect();
    expect(subtreeObservers).toBe(base);
  });

  test("queueing a mutation record: without subtree registrations only the target's own observers see it", () => {
    const list = document.body!.appendChild(document.createElement("ul"));
    const item = list.appendChild(document.createElement("li"));
    const deep = item.appendChild(document.createElement("span"));
    const mo = new MutationObserver(() => {});
    mo.observe(list, { childList: true, attributes: true });
    deep.remove();
    item.setAttribute("x", "1");
    list.setAttribute("y", "1");
    item.remove();
    expect(mo.takeRecords().map((r) => `${r.type}:${(r.target as Element).localName}`)).toEqual([
      "attributes:ul",
      "childList:ul",
    ]);
    mo.disconnect();
  });

  test("transient observers still follow a subtree observer while childList-only observers are connected", () => {
    const root = document.body!.appendChild(document.createElement("section"));
    const child = root.appendChild(document.createElement("div"));
    const listOnly = new MutationObserver(() => {});
    listOnly.observe(document.body!, { childList: true });
    const deep = new MutationObserver(() => {});
    deep.observe(root, { attributes: true, childList: true, subtree: true });
    child.remove();
    child.setAttribute("x", "1");
    expect(deep.takeRecords().map((r) => `${r.type}:${(r.target as Element).localName}`)).toEqual([
      "childList:section",
      "attributes:div",
    ]);
    deep.disconnect();
    listOnly.disconnect();
  });
});
