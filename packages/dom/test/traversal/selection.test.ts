/**
 * Selection and live-range bookkeeping beyond the WPT range suites.
 *
 * Spec:
 *   - Selection API — https://w3c.github.io/selection-api/#selection-interface
 *   - live ranges — https://dom.spec.whatwg.org/#concept-live-range
 *   - StaticRange — https://dom.spec.whatwg.org/#interface-staticrange
 *   - Range.toString — https://dom.spec.whatwg.org/#dom-range-stringifier
 *   - createContextualFragment — https://html.spec.whatwg.org/#dom-range-createcontextualfragment
 *   - CSSOM View Range geometry — https://drafts.csswg.org/cssom-view/#extensions-to-the-range-interface
 */
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { createWindow, installGlobals, Range, StaticRange, type Document } from "../../src/index.ts";
import { VirtualClock, installClock } from "../../src/internal.ts";
import { $ranges } from "../../src/keys.ts";
import { liveRangeCount } from "../../src/traversal/live.ts";

let window: ReturnType<typeof createWindow>;
let document: Document;

beforeEach(() => {
  window = createWindow();
  document = window.document;
});
afterEach(() => window.close());

describe("Selection — https://w3c.github.io/selection-api/#selection-interface", () => {
  test.each([false, true])(
    "selectionchange runs after microtasks and before a 0 ms timer (skip idle time: %s, https://w3c.github.io/selection-api/#scheduling-selectionhange-event)",
    async (skip) => {
      const window = createWindow();
      // A scratch global with the window installed and its timers on the clock, as in the environments.
      const g = { Date, performance } as unknown as Record<PropertyKey, unknown>;
      const uninstallGlobals = installGlobals(window, g);
      const clock = installClock(new VirtualClock({ skip }), g);
      const setTimeout = g.setTimeout as (callback: () => void, ms: number) => unknown;
      try {
        const doc = window.document;
        const log: string[] = [];
        doc.addEventListener("selectionchange", () => log.push("selectionchange"));
        doc.body!.innerHTML = "<p>hi</p>";
        const selection = doc.getSelection()!;
        const select = () => selection.selectAllChildren(doc.body!);
        const clear = () => selection.removeAllRanges();
        // A few rounds (each a change: select, then clear): on the skipping clock a real timer lost
        // this race only some of the time.
        for (const move of [select, clear, select, clear, select]) {
          const beforeMove = log.length;
          move();
          expect(log).toHaveLength(beforeMove);
          await Promise.resolve();
          expect(log).toHaveLength(beforeMove);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          log.push("timer");
        }
        expect({ skip, log }).toEqual({ skip, log: Array(5).fill(["selectionchange", "timer"]).flat() });
      } finally {
        clock.uninstall();
        uninstallGlobals();
        window.close();
      }
    },
  );

  test("selectionchange fires once per task for moves that change the boundary points, and not for a move to where the selection already is (https://w3c.github.io/selection-api/#selectionchange-event)", async () => {
    const window = createWindow();
    const g = { Date, performance } as unknown as Record<PropertyKey, unknown>;
    const uninstallGlobals = installGlobals(window, g);
    const clock = installClock(new VirtualClock({ skip: true }), g);
    const setTimeout = g.setTimeout as (callback: () => void, ms: number) => unknown;
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      const doc = window.document;
      doc.body!.innerHTML = "<p>hello</p><p>world</p>";
      const text = (i: number) => doc.body!.childNodes[i]!.firstChild!;
      const selection = doc.getSelection()!;
      let events = 0;
      doc.addEventListener("selectionchange", () => events++);
      const fired = async (move: () => void): Promise<number> => {
        events = 0;
        move();
        await tick();
        return events;
      };
      expect(await fired(() => selection.collapse(text(0), 1))).toBe(1);
      // The selection's own range moved in place: a change like any other.
      expect(await fired(() => selection.collapse(text(1), 2))).toBe(1);
      // Several moves in one task: one event.
      expect(
        await fired(() => {
          selection.collapse(text(0), 0);
          selection.extend(text(1), 3);
          selection.collapseToEnd();
        }),
      ).toBe(1);
      // To the same boundary points: not a change, in place or with a new range.
      expect(await fired(() => selection.collapse(text(1), 3))).toBe(0);
      expect(await fired(() => selection.setBaseAndExtent(text(1), 3, text(1), 3))).toBe(0);
      selection.getRangeAt(0);
      expect(await fired(() => selection.collapse(text(1), 3))).toBe(0);
      expect(await fired(() => selection.collapse(text(1), 4))).toBe(1);
      expect(await fired(() => selection.removeAllRanges())).toBe(1);
    } finally {
      clock.uninstall();
      uninstallGlobals();
      window.close();
    }
  });

  test("getSelection() returns one Selection per document, initially empty", () => {
    const sel = document.getSelection()!;
    expect(sel).toBe(document.getSelection());
    expect(sel.rangeCount).toBe(0);
    expect(sel.type).toBe("None");
    expect(sel.anchorNode).toBeNull();
    expect(() => sel.getRangeAt(0)).toThrow(expect.objectContaining({ name: "IndexSizeError" }));
  });

  test("collapse / extend / setBaseAndExtent maintain anchor, focus and direction", () => {
    document.body!.innerHTML = "<p>hello world</p>";
    const text = document.body!.firstChild!.firstChild!;
    const sel = document.getSelection()!;
    sel.collapse(text, 5);
    expect(sel.type).toBe("Caret");
    expect(sel.isCollapsed).toBe(true);
    sel.extend(text, 0);
    expect(sel.anchorOffset).toBe(5);
    expect(sel.focusOffset).toBe(0);
    expect(sel.direction).toBe("backward");
    expect(sel.toString()).toBe("hello");
    sel.setBaseAndExtent(text, 6, text, 11);
    expect(sel.toString()).toBe("world");
    expect(sel.direction).toBe("forward");
    expect(sel.getRangeAt(0).startOffset).toBe(6);
  });

  test("addRange keeps the same Range object (live), removeAllRanges clears", () => {
    document.body!.innerHTML = "<p>abc</p>";
    const p = document.body!.firstChild!;
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = document.getSelection()!;
    sel.addRange(range);
    expect(sel.getRangeAt(0)).toBe(range);
    expect(sel.containsNode(p.firstChild!)).toBe(true);
    sel.removeAllRanges();
    expect(sel.rangeCount).toBe(0);
  });

  test("selectAllChildren / deleteFromDocument / collapseToEnd", () => {
    document.body!.innerHTML = "<div><b>x</b>y</div>";
    const div = document.body!.firstChild!;
    const sel = document.getSelection()!;
    sel.selectAllChildren(div);
    expect(sel.toString()).toBe("xy");
    sel.deleteFromDocument();
    expect(div.childNodes.length).toBe(0);
    sel.collapseToEnd();
    expect(sel.isCollapsed).toBe(true);
  });

  test("nodes outside the document are ignored by collapse()", () => {
    const sel = document.getSelection()!;
    sel.collapse(document.createElement("div"), 0);
    expect(sel.rangeCount).toBe(0);
  });
});

describe("live ranges — https://dom.spec.whatwg.org/#concept-live-range", () => {
  test("a range the selection made and replaced without handing it out stops being tracked at the next mutation; one returned by getRangeAt() stays live", () => {
    const list = document.createElement("ul");
    for (let i = 0; i < 6; i++) list.appendChild(document.createElement("li")).textContent = `row ${i}`;
    document.body!.appendChild(list);
    const selection = document.getSelection()!;
    const text = (i: number) => list.children[i]!.firstChild!;

    // Crossing subtrees in the same tree also reuses the selection's owned range in place.
    const before = liveRangeCount;
    for (let i = 0; i < 5; i++) selection.setBaseAndExtent(text(i), 0, text(5), 1);
    expect(liveRangeCount - before).toBe(1);
    list.removeChild(list.children[4]!);
    expect(liveRangeCount - before).toBe(1);

    // Replacing an owned range via removeAllRanges/collapse retires it without waiting for GC.
    const extra = document.createRange();
    selection.removeAllRanges();
    expect(liveRangeCount - before).toBe(1);
    expect(extra).toBeDefined();

    // Handed out: the caller may keep it, so it has to follow mutations after it is replaced.
    selection.collapse(text(1), 3);
    const kept = selection.getRangeAt(0);
    selection.collapse(text(2), 0);
    expect(selection.getRangeAt(0)).not.toBe(kept);
    list.removeChild(list.children[1]!);
    expect([kept.startContainer, kept.startOffset]).toEqual([list, 1]);
    // And the selection's own range followed the same removal.
    expect(selection.anchorNode).toBe(list.children[1]!.firstChild);

    // A range added by the caller is the caller's as well.
    const added = document.createRange();
    added.setStart(text(0), 2);
    selection.removeAllRanges();
    selection.addRange(added);
    selection.collapse(text(2), 0);
    list.removeChild(list.firstChild!);
    expect([added.startContainer, added.startOffset]).toEqual([list, 0]);
  });

  // The selection moves its own range in place while nobody else can have it
  // (Selection.ts #setNewRange), so a moving caret makes no Range, no WeakRef and no list entry.
  test("moving the selection (collapse, extend, collapseToStart/End, selectAllChildren, setBaseAndExtent within a node) keeps one live range registered, with no mutation in between", () => {
    document.body!.innerHTML = "<ul><li>row 0</li><li>row 1</li><li>row 2</li></ul>";
    const list = document.body!.firstChild!;
    const text = (i: number) => list.childNodes[i]!.firstChild!;
    const selection = document.getSelection()!;
    const before = liveRangeCount;
    const move = (i: number, collapse: "collapseToStart" | "collapseToEnd") => {
      selection.collapse(text(i % 3), i % 4);
      selection.extend(text((i + 1) % 3), 2);
      selection[collapse]();
      selection.selectAllChildren(list.childNodes[i % 3]!);
      // Anchor and focus in one node or in siblings, as user-event sets a caret. (Across subtrees
      // it builds a new range, which leaves the list at the next mutation: the first test above.)
      selection.setBaseAndExtent(text(2), 1, text(2), 3);
    };
    for (let i = 0; i < 300; i += 2) {
      move(i, "collapseToStart");
      move(i + 1, "collapseToEnd");
    }
    expect(liveRangeCount - before).toBe(1);
    // And that one range is where the last move put it, and still live.
    expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual([
      text(2),
      1,
      text(2),
      3,
    ]);
    list.removeChild(list.childNodes[2]!);
    expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual([
      list,
      2,
      list,
      2,
    ]);
  });

  test("setBaseAndExtent across disjoint trees (light DOM and shadow root) collapses cleanly to focus", () => {
    document.body!.innerHTML = "<div id=host></div><p>light</p>";
    const host = document.getElementById("host")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<span>shadow</span>";
    const lightText = document.body!.lastChild!.firstChild!;
    const shadowText = shadow.firstChild!.firstChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(lightText, 1, shadowText, 3);
    expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual([
      shadowText,
      3,
      shadowText,
      3,
    ]);
  });

  test("a move in place takes the boundary marks along: removing an ancestor of the new position moves the selection to the parent (https://dom.spec.whatwg.org/#concept-node-remove steps 4-5)", () => {
    document.body!.innerHTML = "<p>first</p><div><section><b>deep</b></section></div><p>last</p>";
    const [first, div, last] = [...document.body!.childNodes];
    const deep = div!.firstChild!.firstChild!.firstChild!;
    const selection = document.getSelection()!;
    selection.collapse(first!.firstChild!, 2);
    // In place, into a subtree that has had no boundary point so far.
    selection.collapse(deep, 3);
    div!.removeChild(div!.firstChild!);
    expect([selection.anchorNode, selection.anchorOffset, selection.isCollapsed]).toEqual([div, 0, true]);
    // In place again, as a range across two subtrees: both ends follow their own removal.
    selection.collapse(first!.firstChild!, 1);
    selection.extend(last!.firstChild!, 2);
    document.body!.removeChild(last!);
    expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual([
      first!.firstChild,
      1,
      document.body,
      2,
    ]);
    document.body!.removeChild(first!);
    expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual([
      document.body,
      0,
      document.body,
      1,
    ]);
  });

  test("a range handed out by getRangeAt() stays where it is when the selection moves, and the selection's next range is the selection's own again", () => {
    document.body!.innerHTML = "<p>one</p><p>two</p><p>three</p>";
    const text = (i: number) => document.body!.childNodes[i]!.firstChild!;
    const selection = document.getSelection()!;
    selection.collapse(text(0), 1);
    selection.collapse(text(1), 2);
    const handedOut = selection.getRangeAt(0);
    expect(selection.getRangeAt(0)).toBe(handedOut);
    selection.collapse(text(2), 3);
    selection.extend(text(2), 5);
    expect([handedOut.startContainer, handedOut.startOffset, handedOut.collapsed]).toEqual([text(1), 2, true]);
    const next = selection.getRangeAt(0);
    expect(next).not.toBe(handedOut);
    expect([next.startOffset, next.endOffset]).toEqual([3, 5]);
    // Both are live: each follows the removal of its own node.
    document.body!.removeChild(document.body!.childNodes[1]!);
    document.body!.removeChild(document.body!.childNodes[1]!);
    expect([handedOut.startContainer, handedOut.startOffset]).toEqual([document.body, 1]);
    expect([next.startContainer, next.startOffset, next.endOffset]).toEqual([document.body, 1, 1]);
  });

  test("after its node is adopted into another document, the selection's range moves back in place and follows this document's mutations again (https://dom.spec.whatwg.org/#concept-node-adopt)", () => {
    document.body!.innerHTML = "<p>stays</p><p>leaves</p>";
    const [stays, leaves] = [...document.body!.childNodes];
    const selection = document.getSelection()!;
    selection.collapse(leaves!.firstChild!, 2);
    const otherWindow = createWindow();
    onTestFinished(() => otherWindow.close());
    const other = otherWindow.document;
    // Adopting removes the node first: the caret moves to (body, 1) and stays in this document.
    other.adoptNode(leaves!);
    expect([selection.anchorNode, selection.anchorOffset]).toEqual([document.body, 1]);
    const before = liveRangeCount;
    selection.collapse(stays!.firstChild!, 3);
    expect(liveRangeCount).toBe(before);
    document.body!.removeChild(stays!);
    expect([selection.anchorNode, selection.anchorOffset]).toEqual([document.body, 0]);
    // The other document's mutations do not reach it.
    other.body!.append(leaves!, "x");
    expect([selection.anchorNode, selection.anchorOffset]).toEqual([document.body, 0]);
  });

  test("boundary points follow insertions, removals and data changes", () => {
    document.body!.innerHTML = "<p>abcdef</p>";
    const p = document.body!.firstChild!;
    const text = p.firstChild as unknown as {
      data: string;
      insertData(o: number, d: string): void;
      splitText(o: number): unknown;
    };
    const range = document.createRange();
    range.setStart(text as never, 2);
    range.setEnd(text as never, 4);
    text.insertData(0, "XX");
    expect([range.startOffset, range.endOffset]).toEqual([4, 6]);
    text.splitText(5);
    expect(range.endContainer).toBe(p.childNodes[1]);
    expect(range.endOffset).toBe(1);
    document.body!.removeChild(p);
    expect(range.startContainer).toBe(document.body);
    expect(range.collapsed).toBe(true);
  });

  test("ranges are registered per document, so other documents' mutations do not scan them", () => {
    const otherWindow = createWindow();
    onTestFinished(() => otherWindow.close());
    const other = otherWindow.document;
    const r = other.createRange();
    const { refs } = other[$ranges] as { refs: WeakRef<Range>[] };
    expect(refs[0]!.deref()).toBe(r);
    const deref = vi.spyOn(refs[0]!, "deref");
    try {
      const text = document.createTextNode("abc");
      document.body!.append(text);
      const local = document.createRange();
      local.setStart(text, 1);
      local.collapse(true);
      text.insertData(0, "x");
      expect(local.startOffset).toBe(2);
      expect(deref).not.toHaveBeenCalled();
    } finally {
      deref.mockRestore();
    }
  });
});

describe("StaticRange — https://dom.spec.whatwg.org/#interface-staticrange", () => {
  test("StaticRange is not live and validates its containers", () => {
    const text = document.createTextNode("abc");
    const s = new StaticRange({ startContainer: text, startOffset: 1, endContainer: text, endOffset: 2 });
    text.data = "";
    expect(s.startOffset).toBe(1);
    expect(
      () => new StaticRange({ startContainer: document.doctype!, startOffset: 0, endContainer: text, endOffset: 0 }),
    ).toThrow(expect.objectContaining({ name: "InvalidNodeTypeError" }));
  });
});

describe("Range stringifier — https://dom.spec.whatwg.org/#dom-range-stringifier", () => {
  test("toString joins the text in the range in tree order", () => {
    document.body!.innerHTML = "<p>one <b>two</b> three</p>";
    const range = new Range();
    range.selectNodeContents(document.body!.firstChild!);
    expect(range.toString()).toBe("one two three");
  });
});

describe("createContextualFragment — https://html.spec.whatwg.org/#dom-range-createcontextualfragment", () => {
  test("parses markup into a fragment", () => {
    document.body!.innerHTML = "<p>one <b>two</b> three</p>";
    const range = new Range();
    range.selectNodeContents(document.body!.firstChild!);
    const frag = range.createContextualFragment("<i>x</i>");
    expect(frag.firstChild!.nodeName).toBe("I");
  });
});

describe("Extensions to the Range Interface without layout — https://drafts.csswg.org/cssom-view/#extensions-to-the-range-interface", () => {
  test("getBoundingClientRect returns zero width by default", () => {
    document.body!.innerHTML = "<p>one <b>two</b> three</p>";
    const range = new Range();
    range.selectNodeContents(document.body!.firstChild!);
    expect(range.getBoundingClientRect().width).toBe(0);
  });
});
