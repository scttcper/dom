/**
 * The mutation algorithms skip mutation records, slot assignment and custom element hooks for a
 * document that has never needed them. The gates are kept per document (sticky `[$observed]`,
 * `[$shadowSeen]`, `[$customSeen]`), so a MutationObserver, shadow root or definition left in one
 * window of a test worker costs the other windows' documents nothing, and adoption carries each
 * flag to the new document so whatever moved keeps working there.
 *
 * Spec: DOM Standard
 *   - adopt: https://dom.spec.whatwg.org/#concept-node-adopt
 *   - queue a mutation record: https://dom.spec.whatwg.org/#queueing-a-mutation-record
 *   - add transient registered observers: https://dom.spec.whatwg.org/#add-transient-registered-observers
 *   - assign slottables: https://dom.spec.whatwg.org/#assign-slotables
 *   - signal a slot change: https://dom.spec.whatwg.org/#signal-a-slot-change
 *   - clone a node: https://dom.spec.whatwg.org/#concept-node-clone
 * Spec: HTML Standard
 *   - custom element reactions: https://html.spec.whatwg.org/#custom-element-reactions
 *   - HTML element constructors: https://html.spec.whatwg.org/#html-element-constructors
 */
import { describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import { createWindow, currentWindowOrNull, setCurrentWindow } from "@ctrl/dom";
import { differential, differentialAsync, type AnyWindow } from "../../../../tests/compat/src/harness.ts";
import { createTestWindow } from "../create-test-window.ts";
import { $customSeen, $observed, $shadowSeen } from "../../src/keys.ts";

interface Gates {
  [$observed]: boolean;
  [$shadowSeen]: boolean;
  [$customSeen]: boolean;
}

const gates = (document: unknown) => {
  const d = document as Gates;
  return { observed: d[$observed], shadowSeen: d[$shadowSeen], customSeen: d[$customSeen] };
};

/** A @ctrl/dom window closed after the test, driven through the same untyped surface as the differential scenarios. */
const testWindow = (): AnyWindow => createTestWindow();

const NONE = { observed: false, shadowSeen: false, customSeen: false };

/** Runs a two-window scenario on @ctrl/dom and on jsdom (one JSDOM per window), restoring the current window. */
function inTwoWindows<T>(scenario: (a: AnyWindow, b: AnyWindow) => T): { ours: T; jsdom: T } {
  const previous = currentWindowOrNull();
  const a = createWindow();
  // Created second, so B is @ctrl/dom's current window while the scenario runs.
  const b = createWindow();
  try {
    const ours = scenario(a, b);
    const ja = new JSDOM("<!doctype html><body></body>").window;
    const jb = new JSDOM("<!doctype html><body></body>").window;
    const jsdom = scenario(ja, jb);
    ja.close();
    jb.close();
    return { ours, jsdom };
  } finally {
    b.close();
    a.close();
    setCurrentWindow(previous);
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const summarize = (records: AnyWindow[]) =>
  records.map((r) => [r.type, r.target, r.attributeName, r.oldValue, [...r.addedNodes], [...r.removedNodes]]);

describe("queue a mutation record — https://dom.spec.whatwg.org/#queueing-a-mutation-record", () => {
  differential(
    "an observed node adopted into another document still gets childList, attributes and characterData records there",
    (w) => {
      const target = w.document.createElement("div");
      target.innerHTML = "<p>a</p>";
      const mo = new w.MutationObserver(() => {});
      mo.observe(target, {
        childList: true,
        attributes: true,
        characterData: true,
        subtree: true,
        attributeOldValue: true,
        characterDataOldValue: true,
      });
      const other = w.document.implementation.createHTMLDocument("other");
      other.body.append(target);
      target.append(other.createElement("span"));
      target.setAttribute("title", "t");
      target.firstChild.firstChild.data = "b";
      target.firstChild.remove();
      return summarize(mo.takeRecords());
    },
  );

  differential("records for an adopted fragment's children reach an observer of the new parent's document", (w) => {
    const other = w.document.implementation.createHTMLDocument("other");
    const parent = other.createElement("div");
    other.body.append(parent);
    const mo = new w.MutationObserver(() => {});
    mo.observe(other.body, { childList: true, subtree: true });
    const fragment = w.document.createDocumentFragment();
    fragment.append(w.document.createElement("i"), w.document.createElement("b"));
    parent.append(fragment);
    parent.replaceChildren(w.document.createElement("u"));
    return summarize(mo.takeRecords());
  });
});

describe("add transient registered observers — https://dom.spec.whatwg.org/#add-transient-registered-observers", () => {
  // Not differential: jsdom adds no transient registered observers, so it never reports the
  // second removal (with or without the adoption).
  test("a transient observer still reports a removal from the removed subtree after it is adopted", () => {
    const w = testWindow();
    w.document.body.innerHTML = '<div id="parent"><section id="child"><p id="grandchild"></p></section></div>';
    const parent = w.document.getElementById("parent");
    const mo = new w.MutationObserver(() => {});
    mo.observe(parent, { childList: true, subtree: true });
    const child = w.document.getElementById("child");
    const grandchild = child.firstChild;
    child.remove();
    const other = w.document.implementation.createHTMLDocument("other");
    other.body.append(child);
    grandchild.remove();
    expect(summarize(mo.takeRecords())).toEqual([
      ["childList", parent, null, null, [], [child]],
      ["childList", child, null, null, [], [grandchild]],
    ]);
  });
});

describe("per-document observer gate — https://dom.spec.whatwg.org/#concept-node-adopt", () => {
  test("an observer in window A leaves window B's document unobserved", () => {
    const a = testWindow();
    const mo = new a.MutationObserver(() => {});
    mo.observe(a.document.body, { childList: true, subtree: true });
    const b = testWindow();
    b.document.body.innerHTML = "<p>one</p>";
    b.document.body.firstChild.remove();
    a.document.body.append(a.document.createElement("p"));
    expect(mo.takeRecords()).toHaveLength(1);
    expect(gates(a.document).observed).toBe(true);
    expect(gates(b.document)).toEqual(NONE);
  });

  test("adoption carries the observed flag to the new document one way only", () => {
    const w = testWindow();
    const node = w.document.createElement("div");
    new w.MutationObserver(() => {}).observe(node, { attributes: true });
    const other = w.document.implementation.createHTMLDocument("other");
    const untouched = w.document.implementation.createHTMLDocument("untouched");
    other.body.append(node);
    other.body.append(untouched.createElement("p"));
    expect([gates(w.document).observed, gates(other).observed, gates(untouched).observed]).toEqual([true, true, false]);
  });
});

/** A host with named slots `s` and `t` and a default slot in an open shadow root, adopted into a windowless document. */
async function slotsAfterAdoption(w: AnyWindow) {
  const host = w.document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<slot name="s"></slot><slot name="t"></slot><slot></slot>';
  const [s, t, fallback] = root.querySelectorAll("slot");
  const events: (string | null)[] = [];
  root.addEventListener("slotchange", (e: AnyWindow) => events.push(e.target.getAttribute("name")));
  const other = w.document.implementation.createHTMLDocument("other");
  other.body.append(host);
  const span = other.createElement("span");
  span.slot = "s";
  const text = other.createTextNode("x");
  host.append(span, text);
  await tick();
  const inserted = [
    span.assignedSlot,
    text.assignedSlot,
    s.assignedNodes(),
    fallback.assignedNodes(),
    events.splice(0),
  ];
  span.slot = "t";
  await tick();
  const renamed = [span.assignedSlot, s.assignedNodes(), t.assignedNodes(), events.splice(0)];
  span.remove();
  await tick();
  const removed = [span.assignedSlot, t.assignedNodes(), events.splice(0)];
  return { inserted, renamed, removed };
}

describe("assign slottables — https://dom.spec.whatwg.org/#assign-slotables", () => {
  differentialAsync(
    "a shadow host adopted into another document still assigns inserted, renamed and removed slottables and fires slotchange",
    slotsAfterAdoption,
  );

  test("a shadow root in window A leaves window B's document without slot bookkeeping", () => {
    const a = testWindow();
    a.document.body.innerHTML = '<div id="host"><span slot="s"></span></div>';
    a.document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = '<slot name="s"></slot>';
    const b = testWindow();
    b.document.body.innerHTML = '<div><span slot="s"></span></div>';
    b.document.body.firstChild.firstChild.remove();
    expect((a.document.querySelector("span") as AnyWindow).assignedSlot).not.toBeNull();
    expect(gates(a.document).shadowSeen).toBe(true);
    expect(gates(b.document)).toEqual(NONE);
  });
});

/** A logging autonomous custom element class extending window `w`'s HTMLElement. */
function loggingClass(w: AnyWindow, log: string[]) {
  return class Logged extends w.HTMLElement {
    static observedAttributes = ["a"];
    constructor() {
      super();
      log.push("constructor");
    }
    connectedCallback() {
      log.push(`connected ${this.ownerDocument.title}`);
    }
    disconnectedCallback() {
      log.push("disconnected");
    }
    adoptedCallback(oldDocument: AnyWindow, newDocument: AnyWindow) {
      log.push(`adopted ${oldDocument.title} -> ${newDocument.title}`);
    }
    attributeChangedCallback(name: string, oldValue: string | null, value: string | null) {
      log.push(`attributeChanged ${name} ${oldValue} ${value}`);
    }
  };
}

describe("custom element reactions — https://html.spec.whatwg.org/#custom-element-reactions", () => {
  differential(
    "a custom element moved into another document of its window still gets disconnected, adopted, connected and attributeChanged callbacks",
    (w) => {
      const log: string[] = [];
      w.customElements.define("x-moved", loggingClass(w, log));
      w.document.title = "A";
      const el = w.document.createElement("x-moved");
      w.document.body.append(el);
      const other = w.document.implementation.createHTMLDocument("other");
      other.body.append(el);
      el.setAttribute("a", "1");
      el.remove();
      return log;
    },
  );

  test("a custom element moved into window B's document still gets its callbacks there (differential: jsdom)", () => {
    const expected = [
      "constructor",
      "connected A",
      "disconnected",
      "adopted A -> other",
      "connected other",
      "attributeChanged a null 1",
      "disconnected",
      "adopted other -> B",
      "connected B",
      "attributeChanged a 1 2",
      "disconnected",
    ];
    const { ours, jsdom } = inTwoWindows((a, b) => {
      const log: string[] = [];
      a.customElements.define("x-traveler", loggingClass(a, log));
      a.document.title = "A";
      b.document.title = "B";
      const el = a.document.createElement("x-traveler");
      a.document.body.append(el);
      const other = a.document.implementation.createHTMLDocument("other");
      other.body.append(el);
      el.setAttribute("a", "1");
      b.document.body.append(el);
      el.setAttribute("a", "2");
      el.remove();
      return log;
    });
    expect(ours).toEqual(jsdom);
    expect(ours).toEqual(expected);
  });

  test("HTML element constructors: `new C()` for window A's definition while window B is current still reacts in B's document (differential: jsdom)", () => {
    const { ours, jsdom } = inTwoWindows((a, b) => {
      const log: string[] = [];
      const C = loggingClass(a, log);
      a.customElements.define("x-constructed", C);
      a.document.title = "A";
      b.document.title = "B";
      const el = new C();
      b.document.body.append(el);
      el.setAttribute("a", "1");
      el.remove();
      return [el instanceof C, ...log];
    });
    expect(ours).toEqual(jsdom);
    expect(ours).toEqual([
      true,
      "constructor",
      "adopted A -> B",
      "connected B",
      "attributeChanged a null 1",
      "disconnected",
    ]);
  });
});

describe("clone a node — https://dom.spec.whatwg.org/#concept-node-clone", () => {
  differential("importNode of an undefined custom element from a windowless document upgrades the copy", (w) => {
    const log: string[] = [];
    const C = loggingClass(w, log);
    w.customElements.define("x-imported", C);
    w.document.title = "A";
    const other = w.document.implementation.createHTMLDocument("other");
    const source = other.createElement("x-imported");
    source.setAttribute("a", "1");
    const copy = w.document.importNode(source, true);
    return [source instanceof C, copy instanceof C, ...log];
  });

  differential("importNode of a customized built-in into a windowless document keeps its is value", (w) => {
    class Fancy extends w.HTMLButtonElement {}
    w.customElements.define("x-fancy", Fancy, { extends: "button" });
    const source = w.document.createElement("button", { is: "x-fancy" });
    const other = w.document.implementation.createHTMLDocument("other");
    const copy = other.importNode(source, true);
    const before = copy instanceof Fancy;
    w.document.body.append(copy);
    return [source instanceof Fancy, before, copy instanceof Fancy];
  });

  differential("cloneNode of a customized built-in adopted into a windowless document keeps its is value", (w) => {
    class Fancy extends w.HTMLButtonElement {}
    w.customElements.define("x-fancy-clone", Fancy, { extends: "button" });
    const source = w.document.createElement("button", { is: "x-fancy-clone" });
    const other = w.document.implementation.createHTMLDocument("other");
    other.body.append(source);
    const copy = source.cloneNode(true);
    const before = copy instanceof Fancy;
    w.document.body.append(copy);
    return [source instanceof Fancy, before, copy instanceof Fancy];
  });

  differential("cloneNode of a defined custom element constructs the copy in the same document", (w) => {
    const log: string[] = [];
    const C = loggingClass(w, log);
    w.customElements.define("x-cloned", C);
    w.document.title = "A";
    const el = w.document.createElement("x-cloned");
    el.setAttribute("a", "1");
    const copy = el.cloneNode(true);
    return [copy instanceof C, ...log];
  });
});

describe("per-document custom element gate — https://html.spec.whatwg.org/#custom-element-reactions", () => {
  test("defining an element in window A leaves window B's document without custom element hooks", () => {
    const a = testWindow();
    a.customElements.define("x-only-a", class extends a.HTMLElement {});
    const b = testWindow();
    b.document.body.innerHTML = "<x-only-a></x-only-a><x-other></x-other>";
    b.document.body.replaceChildren();
    expect(gates(a.document).customSeen).toBe(true);
    expect(gates(b.document)).toEqual(NONE);
  });

  test("an element given an is value marks its own document", () => {
    const w = testWindow();
    const other = w.document.implementation.createHTMLDocument("other");
    other.createElement("button", { is: "x-later" });
    expect([gates(other).customSeen, gates(w.document).customSeen]).toEqual([true, false]);
  });

  test("a fresh window's document has every gate off", () => {
    const w = testWindow();
    w.document.body.innerHTML = "<p>hi</p>";
    expect(gates(w.document)).toEqual(NONE);
  });
});

// Template contents live in their own inert document, which never gets a definition of its own:
// the elements become custom when they are cloned, imported or adopted into the window's document.
describe("template contents — https://html.spec.whatwg.org/#template-contents", () => {
  function defineBoth(w: ReturnType<typeof testWindow>) {
    class Autonomous extends w.HTMLElement {
      connectedCallback() {
        this.setAttribute("data-connected", "");
      }
    }
    class Customized extends w.HTMLButtonElement {
      connectedCallback() {
        this.setAttribute("data-connected", "");
      }
    }
    w.customElements.define("x-auto", Autonomous);
    w.customElements.define("x-button", Customized, { extends: "button" });
    const template = w.document.createElement("template");
    template.innerHTML = '<button is="x-button"></button><x-auto></x-auto>';
    const host = w.document.body.appendChild(w.document.createElement("div"));
    const state = () => ({
      classes: [host.firstChild instanceof Customized, host.lastChild instanceof Autonomous],
      connected: host.querySelectorAll("[data-connected]").length,
    });
    return { template, host, state };
  }
  const UPGRADED = { classes: [true, true], connected: 2 };

  test("a clone of the contents appended to the document upgrades and connects both kinds of custom element", () => {
    const { template, host, state } = defineBoth(testWindow());
    host.appendChild(template.content.cloneNode(true));
    expect(state()).toEqual(UPGRADED);
  });

  test("importNode of the contents upgrades and connects both kinds of custom element", () => {
    const w = testWindow();
    const { template, host, state } = defineBoth(w);
    host.appendChild(w.document.importNode(template.content, true));
    expect(state()).toEqual(UPGRADED);
  });

  test("the contents themselves, adopted by appending them, upgrade and connect both kinds of custom element", () => {
    const { template, host, state } = defineBoth(testWindow());
    host.appendChild(template.content);
    expect(state()).toEqual(UPGRADED);
  });
});
