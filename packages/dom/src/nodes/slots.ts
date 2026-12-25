// Shadow DOM slot assignment.
// https://dom.spec.whatwg.org/#light-tree-slotables
//
// Slot state lives in module-level WeakMaps keyed by NodeImpl so no node class grows fields for a
// feature most tests never use. The mutation algorithms call in here only when the node document
// is `[$shadowSeen]` (a shadow root has been attached to an element of it, or of a document it
// adopted nodes from), so shadow roots in other windows cost nothing.
//
// HTMLSlotElement implements assignedNodes()/assignedElements()/assign() on top of the exported
// functions; `Element.assignedSlot` / `Text.assignedSlot` use `openAssignedSlot`.

import { ELEMENT_NODE, F_HAS_SHADOW, F_SHADOW_ROOT, TEXT_NODE } from "./constants.ts";
import type { NodeImpl } from "./NodeImpl.ts";
import type { Element } from "./Element.ts";
import type { ShadowRoot } from "./ShadowRoot.ts";
import { attr } from "./attributes.ts";
import { nextInTree, treeRoot } from "./traverse.ts";
import { T } from "./tags.ts";
import { signalSlotChange } from "../observers/queue.ts";
import { $impl, $shadowRoot, $shadowSeen } from "../keys.ts";

/** slot → assigned nodes (https://dom.spec.whatwg.org/#slot-assigned-nodes). */
const assignedNodesOf = new WeakMap<NodeImpl, NodeImpl[]>();
/** slottable → assigned slot (https://dom.spec.whatwg.org/#slotable-assigned-slot). */
const assignedSlotOf = new WeakMap<NodeImpl, NodeImpl>();
// A manual assignment survives detachment so that moving the node back restores it.
// Either endpoint can outlive the other, even when they belong to different documents.
class ManualAssignment extends WeakRef<NodeImpl> {
  declare slot: WeakRef<NodeImpl>;
  constructor(node: NodeImpl, slot: WeakRef<NodeImpl>) {
    super(node);
    this.slot = slot;
  }
}
/** https://dom.spec.whatwg.org/#slot-manually-assigned-nodes */
const manuallyAssignedOf = new WeakMap<NodeImpl, Set<ManualAssignment>>();
/** https://dom.spec.whatwg.org/#slottable-manual-slot-assignment */
const manualSlotOf = new WeakMap<NodeImpl, ManualAssignment>();
const collectedSlottables = new FinalizationRegistry<ManualAssignment>((assignment) => {
  const slot = assignment.slot.deref();
  if (slot !== undefined) manuallyAssignedOf.get(slot)?.delete(assignment);
});

const EMPTY: NodeImpl[] = [];

export function isSlot(n: NodeImpl): boolean {
  return n.tag === T.slot;
}

function isSlottable(n: NodeImpl): boolean {
  return n.type === ELEMENT_NODE || n.type === TEXT_NODE;
}

function shadowOf(host: NodeImpl): ShadowRoot | null {
  return (host.flags & F_HAS_SHADOW) !== 0 ? (host.node as Element)[$shadowRoot]! : null;
}

/** https://dom.spec.whatwg.org/#slot-name */
function slotName(slot: NodeImpl): string {
  return attr(slot, "name") ?? "";
}

/** https://dom.spec.whatwg.org/#slotable-name */
function slottableName(n: NodeImpl): string {
  return n.type === ELEMENT_NODE ? (attr(n, "slot") ?? "") : "";
}

function firstSlotNamed(root: NodeImpl, name: string): NodeImpl | null {
  for (let n = root.first; n !== null; n = nextInTree(n, root)) {
    if (isSlot(n) && slotName(n) === name) return n;
  }
  return null;
}

/** https://dom.spec.whatwg.org/#find-slotables */
export function findSlottables(slot: NodeImpl): NodeImpl[] {
  const result: NodeImpl[] = [];
  const root = treeRoot(slot);
  if ((root.flags & F_SHADOW_ROOT) === 0) return result;
  const shadow = root.node as ShadowRoot;
  const host = root.fragmentHost!;
  if (shadow.slotAssignment === "manual") {
    const manual = manuallyAssignedOf.get(slot);
    if (manual !== undefined) {
      for (const assignment of manual) {
        const node = assignment.deref();
        if (node?.parent === host) result.push(node);
      }
    }
    return result;
  }
  const name = slotName(slot);
  // Only the first slot of this name can receive children. Check once before scanning the host.
  if (host.first === null || firstSlotNamed(root, name) !== slot) return result;
  for (let c: NodeImpl | null = host.first; c !== null; c = c.next) {
    if (isSlottable(c) && slottableName(c) === name) result.push(c);
  }
  return result;
}

/** https://dom.spec.whatwg.org/#find-flattened-slotables */
export function findFlattenedSlottables(slot: NodeImpl): NodeImpl[] {
  const result: NodeImpl[] = [];
  if ((treeRoot(slot).flags & F_SHADOW_ROOT) === 0) return result;
  // Mutations already maintain the assigned list. Only fallback content needs a fresh walk.
  let slottables = assignedNodesOf.get(slot);
  if (slottables === undefined) {
    slottables = [];
    for (let c = slot.first; c !== null; c = c.next) if (isSlottable(c)) slottables.push(c);
  }
  for (const node of slottables) {
    if (isSlot(node) && (treeRoot(node).flags & F_SHADOW_ROOT) !== 0) {
      for (const t of findFlattenedSlottables(node)) result.push(t);
    } else {
      result.push(node);
    }
  }
  return result;
}

/** https://dom.spec.whatwg.org/#assign-slotables */
export function assignSlottables(slot: NodeImpl, slottables = findSlottables(slot)): void {
  const old = assignedNodesOf.get(slot) ?? EMPTY;
  if (old.length === slottables.length && old.every((node, i) => node === slottables[i])) return;

  signalSlotChange(slot);
  // An earlier slot in tree order may have already claimed a moved child.
  if (old.length !== 0) {
    const kept = new Set(slottables);
    for (const node of old) if (assignedSlotOf.get(node) === slot && !kept.has(node)) assignedSlotOf.delete(node);
  }
  if (slottables.length === 0) assignedNodesOf.delete(slot);
  else assignedNodesOf.set(slot, slottables);
  for (const s of slottables) assignedSlotOf.set(s, slot);
}

/** https://dom.spec.whatwg.org/#assign-slotables-for-a-tree */
export function assignSlottablesForTree(root: NodeImpl): void {
  const host = (root.flags & F_SHADOW_ROOT) !== 0 ? root.fragmentHost! : null;
  if (host?.first == null || (root.node as ShadowRoot).slotAssignment === "manual") {
    // Manual assignments use each slot's own ordered list. Empty hosts and detached
    // subtrees can still have old assignments to clear.
    for (let n: NodeImpl | null = root; n !== null; n = nextInTree(n, root)) if (isSlot(n)) assignSlottables(n);
    return;
  }
  // Only the first slot of each name receives children. Keep duplicates in tree
  // order too, so they lose any old assignment and signal in the right order.
  type Assignment = { slot: NodeImpl; nodes: NodeImpl[] | undefined };
  const slots: Assignment[] = [];
  for (let n = root.first; n !== null; n = nextInTree(n, root)) {
    if (isSlot(n)) slots.push({ slot: n, nodes: undefined });
  }
  if (slots.length === 0) return;
  if (slots.length === 1) return assignSlottables(slots[0].slot);

  const firstByName = new Map<string, Assignment>();
  for (const entry of slots) {
    const name = slotName(entry.slot);
    if (!firstByName.has(name)) firstByName.set(name, entry);
  }
  for (let c: NodeImpl | null = host.first; c !== null; c = c.next) {
    if (!isSlottable(c)) continue;
    const entry = firstByName.get(slottableName(c));
    if (entry === undefined) continue;
    if (entry.nodes === undefined) entry.nodes = [c];
    else entry.nodes.push(c);
  }
  for (const { slot, nodes } of slots) assignSlottables(slot, nodes ?? EMPTY);
}

// A slot's assigned nodes are always its find-slottables result (every mutation that can change
// one reassigns it). Removing a child preserves the order of the remaining assignments in either
// mode, and a child gaining a named slot only adds itself, so both edit the list in place.

/**
 * https://dom.spec.whatwg.org/#assign-a-slot (with https://dom.spec.whatwg.org/#find-a-slot), for a
 * child of the shadow host that has no assigned slot.
 */
function assignASlot(slottable: NodeImpl, shadow: ShadowRoot): void {
  const root = shadow[$impl];
  if (shadow.slotAssignment === "manual") {
    const slot = manualSlotOf.get(slottable)?.slot.deref();
    if (slot !== undefined && treeRoot(slot) === root) assignSlottables(slot);
    return;
  }
  const slot = firstSlotNamed(root, slottableName(slottable));
  if (slot === null) return;
  const nodes = assignedNodesOf.get(slot);
  if (nodes === undefined) assignedNodesOf.set(slot, [slottable]);
  else insertInTreeOrder(nodes, slottable, slot);
  assignedSlotOf.set(slottable, slot);
  signalSlotChange(slot);
}

/**
 * Place `slottable` next to its nearest sibling in the slot. Search both ways, since a run of
 * inserts leaves the previous one on either side. Later nodes of the same inserted fragment are
 * siblings already but not assigned yet, so they never match.
 */
function insertInTreeOrder(nodes: NodeImpl[], slottable: NodeImpl, slot: NodeImpl): void {
  let prev = slottable.prev;
  let next = slottable.next;
  while (prev !== null && next !== null) {
    if (assignedSlotOf.get(prev) === slot) {
      // Skip the search for a run of inserts before an end marker.
      if (nodes[nodes.length - 1] === prev) nodes.push(slottable);
      else nodes.splice(nodes.indexOf(prev) + 1, 0, slottable);
      return;
    }
    if (assignedSlotOf.get(next) === slot) {
      nodes.splice(nodes.indexOf(next), 0, slottable);
      return;
    }
    prev = prev.prev;
    next = next.next;
  }
  if (next === null) nodes.push(slottable);
  else nodes.unshift(slottable);
}

function unassign(node: NodeImpl, slot: NodeImpl): void {
  const old = assignedNodesOf.get(slot)!;
  if (old.length === 1) assignedNodesOf.delete(slot);
  else old.splice(old.indexOf(node), 1);
  assignedSlotOf.delete(node);
  signalSlotChange(slot);
}

function hasSlotDescendant(node: NodeImpl): boolean {
  for (let n: NodeImpl | null = node; n !== null; n = nextInTree(n, node)) if (isSlot(n)) return true;
  return false;
}

function isEmptyShadowSlot(parent: NodeImpl): boolean {
  return isSlot(parent) && (treeRoot(parent).flags & F_SHADOW_ROOT) !== 0 && !assignedNodesOf.has(parent);
}

/** https://dom.spec.whatwg.org/#concept-node-insert steps 7.4-7.6, for `node` or each of `nodes`. */
export function slotsAfterInsert(parent: NodeImpl, node: NodeImpl | null, nodes: NodeImpl[] | null): void {
  const count = nodes === null ? 1 : nodes.length;
  for (let i = 0; i < count; i++) {
    const n = nodes === null ? node! : nodes[i];
    if (n.parent !== parent) continue;
    // 7.4: parent is a shadow host and n is a slottable. The spec limits this to "named" slot
    // assignment; with "manual" assignment a node manually assigned while it was elsewhere is
    // revealed when it becomes a child of the host (find a slot checks the manual assignment),
    // which is what browsers and WPT shadow-dom/imperative-slot-api.html expect.
    const shadow = shadowOf(parent);
    if (shadow !== null && isSlottable(n)) assignASlot(n, shadow);
    // 7.5
    if (isEmptyShadowSlot(parent)) signalSlotChange(parent);
    // 7.6: assign slottables for a tree with n's root (only slots inside shadow trees matter).
    if (hasSlotDescendant(n)) {
      const root = treeRoot(n);
      if ((root.flags & F_SHADOW_ROOT) !== 0) assignSlottablesForTree(root);
    }
  }
}

/** https://dom.spec.whatwg.org/#concept-node-remove steps 11-13 (after unlinking). */
export function slotsAfterRemove(node: NodeImpl, parent: NodeImpl): void {
  const slot = assignedSlotOf.get(node);
  if (slot !== undefined) unassign(node, slot);
  if (isEmptyShadowSlot(parent)) signalSlotChange(parent);
  if (hasSlotDescendant(node)) {
    const parentRoot = treeRoot(parent);
    if ((parentRoot.flags & F_SHADOW_ROOT) !== 0) assignSlottablesForTree(parentRoot);
    assignSlottablesForTree(node);
  }
}

/**
 * Attribute change steps for `slot` (on slottables) and `name` (on slots).
 * https://dom.spec.whatwg.org/#slot-name (attribute change steps)
 * https://dom.spec.whatwg.org/#slotable-name (attribute change steps)
 */
export function slotsAttributeChanged(
  el: NodeImpl,
  localName: string,
  oldValue: string | null,
  value: string | null,
): void {
  if (localName === "name" && isSlot(el)) {
    if ((oldValue ?? "") === (value ?? "")) return;
    const root = treeRoot(el);
    if ((root.flags & F_SHADOW_ROOT) !== 0) assignSlottablesForTree(root);
  } else if (localName === "slot") {
    if (el.parent === null || (oldValue ?? "") === (value ?? "")) return;
    const shadow = shadowOf(el.parent);
    // Manual assignment ignores the attribute.
    if (shadow === null || shadow.slotAssignment === "manual") return;
    const slot = assignedSlotOf.get(el);
    if (slot !== undefined) unassign(el, slot);
    assignASlot(el, shadow);
  }
}

/** Assigned slot of a slottable (internal; no open-ness check). */
export function assignedSlot(n: NodeImpl): NodeImpl | null {
  return assignedSlotOf.get(n) ?? null;
}

/** https://dom.spec.whatwg.org/#dom-slotable-assignedslot — assigned slot only when its shadow root is open. */
export function openAssignedSlot(n: NodeImpl): NodeImpl | null {
  const slot = assignedSlotForEventPath(n);
  return slot !== null && shadowOf(n.parent!)!.mode === "open" ? slot : null;
}

/** https://html.spec.whatwg.org/#dom-slot-assignednodes */
export function assignedNodes(slot: NodeImpl, flatten: boolean): NodeImpl[] {
  if (!flatten) return (assignedNodesOf.get(slot) ?? EMPTY).slice();
  return findFlattenedSlottables(slot);
}

/** https://html.spec.whatwg.org/#dom-slot-assignedelements */
export function assignedElements(slot: NodeImpl, flatten: boolean): NodeImpl[] {
  return assignedNodes(slot, flatten).filter((n) => n.type === ELEMENT_NODE);
}

/** https://html.spec.whatwg.org/#dom-slot-assign */
export function assignManually(slot: NodeImpl, nodes: NodeImpl[]): void {
  const previous = manuallyAssignedOf.get(slot);
  const next = new Set<ManualAssignment>();
  let slotRef: WeakRef<NodeImpl> | undefined;
  let otherSlots: Set<NodeImpl> | undefined;
  for (const node of nodes) {
    let assignment = manualSlotOf.get(node);
    if (assignment === undefined) {
      assignment = new ManualAssignment(node, (slotRef ??= new WeakRef(slot)));
      manualSlotOf.set(node, assignment);
      collectedSlottables.register(node, assignment, assignment);
    } else {
      const oldSlot = assignment.slot.deref();
      if (oldSlot !== slot) {
        if (oldSlot !== undefined) {
          manuallyAssignedOf.get(oldSlot)!.delete(assignment);
          (otherSlots ??= new Set()).add(oldSlot);
        }
        assignment.slot = slotRef ??= new WeakRef(slot);
      } else {
        slotRef ??= assignment.slot;
      }
    }
    next.add(assignment);
  }
  if (previous !== undefined) {
    for (const assignment of previous) {
      if (next.has(assignment)) continue;
      const node = assignment.deref();
      if (node !== undefined) manualSlotOf.delete(node);
      collectedSlottables.unregister(assignment);
    }
  }
  if (next.size === 0) manuallyAssignedOf.delete(slot);
  else manuallyAssignedOf.set(slot, next);
  // 5. Assign slottables for a tree with this's root (signals slot changes in tree order).
  const root = treeRoot(slot);
  if ((root.flags & F_SHADOW_ROOT) !== 0) assignSlottablesForTree(root);
  // Slots in other shadow trees that lost a node (the spec's step 5 only covers this's tree;
  // browsers and WPT imperative-slot-api-cross-shadow-root.html update them too).
  if (otherSlots !== undefined) {
    for (const other of otherSlots) if (treeRoot(other) !== root) assignSlottables(other);
  }
}

/** For `getTheParent`: a slottable's assigned slot (when its parent is a shadow host). */
export function assignedSlotForEventPath(n: NodeImpl): NodeImpl | null {
  if (!n.doc[$shadowSeen]) return null;
  const p = n.parent;
  if (p === null || (p.flags & F_HAS_SHADOW) === 0) return null;
  return assignedSlotOf.get(n) ?? null;
}
