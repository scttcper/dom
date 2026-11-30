// https://w3c.github.io/selection-api/#selection-interface
//
// OWNER: dom-core. One Selection per document (document.getSelection(); the window agent's
// window.getSelection() returns the active document's). The selection holds at most one live
// Range plus a direction. No layout: `modify()` is a no-op. A selectionchange event is
// scheduled on the document whenever the selection is associated with a different range
// (https://w3c.github.io/selection-api/#selectionchange-event), like jsdom; mutations of the
// associated range itself do not schedule one.

import { F_SHADOW_ROOT } from "../nodes/constants.ts";
import type { Document } from "../nodes/Document.ts";
import type { Node } from "../nodes/Node.ts";
import type { NodeImpl } from "../nodes/NodeImpl.ts";
import { treeRoot } from "../nodes/traverse.ts";
import { fireAnEvent } from "../events/fire.ts";
// A user agent task on Node's own timer, not the (possibly faked or spied-on) global one: like
// jsdom's internal task queue, selectionchange tasks are invisible to fake timers and setTimeout
// spies (user-event's "do not call setTimeout with delay `null`" relies on that).
import { queueUserAgentTask } from "../window/clock.ts";
import type { EventTarget } from "../events/EventTarget.ts";
import { refileRange, retireLiveRange } from "./live.ts";
import { Range, StaticRange, checkBoundary, compareBoundaryPoints, nodeLength, toNodeImpl } from "./Range.ts";
import { $ec, $eo, $host, $impl, $sc, $so } from "../keys.ts";
import { setToStringTag } from "../events/Event.ts";
import { argumentsRequired } from "../webidl-runtime.ts";

const DIR_NONE = 0;
const DIR_FORWARDS = 1;
const DIR_BACKWARDS = 2;

function toImpl(node: unknown, method: string): NodeImpl {
  return toNodeImpl(node, method, "Selection");
}

/** WebIDL: too few arguments for a non-optional parameter. */
function arity(given: number, required: number, method: string): void {
  if (given < required) argumentsRequired(method, "Selection", required, given);
}

export class Selection {
  #doc: Document;
  #range: Range | null;
  /** `#range` was made here and never returned by getRangeAt(): nothing else can reach it. */
  #owned: boolean;
  #direction: number;
  /** https://w3c.github.io/selection-api/#dfn-has-scheduled-selectionchange-event */
  #scheduled: boolean;

  /** @internal Use document.getSelection(). */
  constructor(doc: Document) {
    this.#doc = doc;
    this.#range = null;
    this.#owned = false;
    this.#direction = DIR_NONE;
    this.#scheduled = false;
  }

  /** Whether the selection's document is a shadow-including inclusive ancestor of `n`. */
  #inDocument(n: NodeImpl): boolean {
    let root = treeRoot(n);
    while ((root.flags & F_SHADOW_ROOT) !== 0) {
      const host = (root.node as unknown as { [$host]: { [$impl]: NodeImpl } | null })[$host];
      if (host === null) return false;
      root = treeRoot(host[$impl]);
    }
    return root === this.#doc[$impl];
  }

  #setNewRange(sc: NodeImpl, so: number, ec: NodeImpl, eo: number, direction: number): void {
    const r = this.#range;
    // Fast path: when the current range was created here and never returned by getRangeAt(),
    // nothing else holds a reference to it, so mutating it in place avoids allocating a new Range
    // and WeakRef and keeps the document's live range list at length 1.
    if (r !== null && this.#owned) {
      const changed = r[$sc] !== sc || r[$so] !== so || r[$ec] !== ec || r[$eo] !== eo;
      this.#direction = direction;
      if (changed) {
        r[$sc] = sc;
        r[$so] = so;
        r[$ec] = ec;
        r[$eo] = eo;
        refileRange(r);
        this.#schedule();
      }
      return;
    }
    this.#set(Range._create(this.#doc, sc, so, ec, eo), direction, true);
  }

  #set(range: Range | null, direction: number, owned = false): void {
    const old = this.#range;
    // A range only this selection could reach stops being live with it (traversal/live.ts).
    if (old !== null && old !== range && this.#owned) retireLiveRange(old);
    this.#range = range;
    this.#owned = owned;
    this.#direction = direction;
    // https://w3c.github.io/selection-api/#selectionchange-event: dissociated from its range or
    // associated with a new one (a new range with the same boundary points is not a change).
    if (old === range) return;
    if (
      old === null ||
      range === null ||
      old[$sc] !== range[$sc] ||
      old[$so] !== range[$so] ||
      old[$ec] !== range[$ec] ||
      old[$eo] !== range[$eo]
    ) {
      this.#schedule();
    }
  }

  /** https://w3c.github.io/selection-api/#scheduling-selectionhange-event */
  #schedule(): void {
    // 1. If target's has scheduled selectionchange event is true, abort these steps.
    if (this.#scheduled) return;
    // 2. Set target's has scheduled selectionchange event to true.
    this.#scheduled = true;
    // 3. Queue a task on the user interaction task source to fire a selectionchange event.
    queueUserAgentTask(() => {
      // https://w3c.github.io/selection-api/#firing-selectionhange-event
      // 1. Set target's has scheduled selectionchange event to false.
      this.#scheduled = false;
      // A closed window's document gets no more tasks.
      const win = this.#doc.defaultView as unknown as { closed?: boolean } | null;
      if (win === null || win.closed === true) return;
      // 2. Fire an event named selectionchange at target (document: does not bubble, like jsdom).
      fireAnEvent("selectionchange", this.#doc as unknown as EventTarget);
    });
  }

  get anchorNode(): Node | null {
    const r = this.#range;
    if (r === null) return null;
    return (this.#direction === DIR_BACKWARDS ? r[$ec] : r[$sc]).node;
  }

  get anchorOffset(): number {
    const r = this.#range;
    if (r === null) return 0;
    return this.#direction === DIR_BACKWARDS ? r[$eo] : r[$so];
  }

  get focusNode(): Node | null {
    const r = this.#range;
    if (r === null) return null;
    return (this.#direction === DIR_BACKWARDS ? r[$sc] : r[$ec]).node;
  }

  get focusOffset(): number {
    const r = this.#range;
    if (r === null) return 0;
    return this.#direction === DIR_BACKWARDS ? r[$so] : r[$eo];
  }

  get isCollapsed(): boolean {
    const r = this.#range;
    return r === null || r.collapsed;
  }

  get rangeCount(): number {
    return this.#range === null ? 0 : 1;
  }

  get type(): string {
    const r = this.#range;
    return r === null ? "None" : r.collapsed ? "Caret" : "Range";
  }

  /** https://w3c.github.io/selection-api/#dom-selection-direction */
  get direction(): string {
    const r = this.#range;
    if (r === null || r.collapsed || this.#direction === DIR_NONE) return "none";
    return this.#direction === DIR_BACKWARDS ? "backward" : "forward";
  }

  /** https://w3c.github.io/selection-api/#dom-selection-getrangeat */
  getRangeAt(index: number): Range {
    const r = this.#range;
    if (Number(index) !== 0 || r === null)
      throw new DOMException(
        `The index provided (${index}) is greater than or equal to the maximum bound (${this.rangeCount}).`,
        "IndexSizeError",
      );
    this.#owned = false;
    return r;
  }

  /** https://w3c.github.io/selection-api/#dom-selection-addrange */
  addRange(range: Range): void {
    arity(arguments.length, 1, "addRange");
    if (!(range instanceof Range))
      throw new TypeError("Failed to execute 'addRange' on 'Selection': parameter 1 is not of type 'Range'.");
    if (range._treeRoot() !== this.#doc[$impl]) return;
    if (this.#range !== null) return;
    this.#set(range, DIR_FORWARDS);
  }

  /** https://w3c.github.io/selection-api/#dom-selection-removerange */
  removeRange(range: Range): void {
    arity(arguments.length, 1, "removeRange");
    if (!(range instanceof Range))
      throw new TypeError("Failed to execute 'removeRange' on 'Selection': parameter 1 is not of type 'Range'.");
    if (range !== this.#range) throw new DOMException("The given range isn't in document.", "NotFoundError");
    this.#set(null, DIR_NONE);
  }

  removeAllRanges(): void {
    this.#set(null, DIR_NONE);
  }

  empty(): void {
    this.removeAllRanges();
  }

  /** https://w3c.github.io/selection-api/#dom-selection-collapse */
  collapse(node: Node | null, offset = 0): void {
    arity(arguments.length, 1, "collapse");
    // Step 1 (`Node?`: undefined is null, https://webidl.spec.whatwg.org/#js-to-nullable).
    if (node == null) {
      this.removeAllRanges();
      return;
    }
    const n = toImpl(node, "collapse");
    const o = Number(offset) >>> 0;
    checkBoundary(n, o);
    if (!this.#inDocument(n)) return;
    this.#setNewRange(n, o, n, o, DIR_FORWARDS);
  }

  setPosition(node: Node | null, offset = 0): void {
    arity(arguments.length, 1, "setPosition");
    this.collapse(node, offset);
  }

  collapseToStart(): void {
    const r = this.#range;
    if (r === null) throw new DOMException("There is no selection to collapse.", "InvalidStateError");
    this.#setNewRange(r[$sc], r[$so], r[$sc], r[$so], DIR_FORWARDS);
  }

  collapseToEnd(): void {
    const r = this.#range;
    if (r === null) throw new DOMException("There is no selection to collapse.", "InvalidStateError");
    this.#setNewRange(r[$ec], r[$eo], r[$ec], r[$eo], DIR_FORWARDS);
  }

  /** https://w3c.github.io/selection-api/#dom-selection-extend */
  extend(node: Node, offset = 0): void {
    arity(arguments.length, 1, "extend");
    const n = toImpl(node, "extend");
    const o = Number(offset) >>> 0;
    if (!this.#inDocument(n)) return;
    const r = this.#range;
    if (r === null) throw new DOMException("This Selection object doesn't have any Ranges.", "InvalidStateError");
    checkBoundary(n, o);
    const anchorNode = this.#direction === DIR_BACKWARDS ? r[$ec] : r[$sc];
    const anchorOffset = this.#direction === DIR_BACKWARDS ? r[$eo] : r[$so];
    if (anchorNode !== n && treeRoot(anchorNode) !== treeRoot(n)) {
      this.#setNewRange(n, o, n, o, DIR_FORWARDS);
    } else if (compareBoundaryPoints(anchorNode, anchorOffset, n, o) > 0) {
      this.#setNewRange(n, o, anchorNode, anchorOffset, DIR_BACKWARDS);
    } else {
      this.#setNewRange(anchorNode, anchorOffset, n, o, DIR_FORWARDS);
    }
  }

  /** https://w3c.github.io/selection-api/#dom-selection-setbaseandextent */
  setBaseAndExtent(anchorNode: Node, anchorOffset: number, focusNode: Node, focusOffset: number): void {
    arity(arguments.length, 4, "setBaseAndExtent");
    const a = toImpl(anchorNode, "setBaseAndExtent");
    const f = toImpl(focusNode, "setBaseAndExtent");
    const ao = Number(anchorOffset) >>> 0;
    const fo = Number(focusOffset) >>> 0;
    checkBoundary(a, ao);
    checkBoundary(f, fo);
    if (!this.#inDocument(a)) return;
    if (a === f || (a.parent !== null && a.parent === f.parent)) {
      if (compareBoundaryPoints(f, fo, a, ao) < 0) this.#setNewRange(f, fo, a, ao, DIR_BACKWARDS);
      else this.#setNewRange(a, ao, f, fo, DIR_FORWARDS);
      return;
    }
    if (!this.#inDocument(f)) return;
    if (treeRoot(a) === treeRoot(f)) {
      if (compareBoundaryPoints(f, fo, a, ao) < 0) this.#setNewRange(f, fo, a, ao, DIR_BACKWARDS);
      else this.#setNewRange(a, ao, f, fo, DIR_FORWARDS);
      return;
    }
    const r = new Range(this.#doc);
    const backwards = compareBoundaryPoints(f, fo, a, ao) < 0;
    if (backwards) {
      r._setStart(f, fo);
      r._setEnd(a, ao);
    } else {
      r._setStart(a, ao);
      r._setEnd(f, fo);
    }
    this.#set(r, backwards ? DIR_BACKWARDS : DIR_FORWARDS, true);
  }

  /** https://w3c.github.io/selection-api/#dom-selection-selectallchildren */
  selectAllChildren(node: Node): void {
    const n = toImpl(node, "selectAllChildren");
    // 1. If node is a DocumentType, throw an InvalidNodeTypeError.
    checkBoundary(n, 0);
    // 2. If node's root is not the document associated with this, return.
    if (!this.#inDocument(n)) return;
    // 3-5. A new range from (node, 0) to (node, node's number of children) — the child count,
    // not the node's length (a Text node gets a collapsed range at offset 0).
    this.#setNewRange(n, 0, n, n.childCount, DIR_FORWARDS);
  }

  /** https://w3c.github.io/selection-api/#dom-selection-deletefromdocument */
  deleteFromDocument(): void {
    this.#range?.deleteContents();
  }

  /** https://w3c.github.io/selection-api/#dom-selection-containsnode */
  containsNode(node: Node, allowPartialContainment = false): boolean {
    arity(arguments.length, 1, "containsNode");
    const n = toImpl(node, "containsNode");
    const r = this.#range;
    if (r === null || !this.#inDocument(n) || treeRoot(n) !== r._treeRoot()) return false;
    const len = nodeLength(n);
    if (allowPartialContainment) {
      return compareBoundaryPoints(r[$sc], r[$so], n, len) <= 0 && compareBoundaryPoints(r[$ec], r[$eo], n, 0) >= 0;
    }
    return compareBoundaryPoints(r[$sc], r[$so], n, 0) <= 0 && compareBoundaryPoints(r[$ec], r[$eo], n, len) >= 0;
  }

  /** https://w3c.github.io/selection-api/#dom-selection-getcomposedranges (no shadow root reparenting) */
  getComposedRanges(..._args: unknown[]): StaticRange[] {
    const r = this.#range;
    if (r === null) return [];
    return [
      new StaticRange({
        startContainer: r[$sc].node,
        startOffset: r[$so],
        endContainer: r[$ec].node,
        endOffset: r[$eo],
      }),
    ];
  }

  /** No layout: https://w3c.github.io/selection-api/#dom-selection-modify is a no-op. */
  modify(_alter?: string, _direction?: string, _granularity?: string): void {}

  toString(): string {
    const r = this.#range;
    return r === null ? "" : r.toString();
  }
}

setToStringTag(Selection);
