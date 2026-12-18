// The event dispatch algorithm.
// https://dom.spec.whatwg.org/#concept-event-dispatch
//
// Hot-path notes (user-event dispatches ~13 events per click and React's root listens to all of
// them, so this runs on every interaction test; most paths are light DOM: no slots, no shadow
// roots, no touch targets, at most one element with activation behavior, and most items
// without a single listener):
// - The path lives in the shared strided `PATH` stack (see Event.ts) — no struct objects.
// - The walk is NodeImpl-centric: stepping to a plain parent reads `impl.parent` and
//   `parent.node`, never `node[$impl]` on the parent wrapper (a megamorphic keyed load, and a
//   Proxy trap on a <form>). "Get the parent" (https://dom.spec.whatwg.org/#get-the-parent) is
//   inlined for nodes (`nodeParentOf`, also behind `Node._getTheParent`); only a Document, a
//   Window and a non-node EventTarget go through their `_getTheParent` override. Nothing else
//   may override it.
// - Activation behavior: `_hasActivationBehavior` is read only on elements whose tag can have
//   it (activation.ts `mayHaveActivationBehavior`), so a click never does string-keyed reads
//   through a <form> Proxy or prototype-chain misses on <div>/<body>/Document/Window.
// - Light paths set event.target once. On paths that can retarget, `invoke` applies the
//   target, related target and touches only for a matching listener chain or legacy alias.
//   After propagation the last struct the bubbling pass would have visited determines them.
// - A platform event type nobody has ever listened for (`typeIdOf` is -1) has no listener to run on any
//   item: both passes are skipped (activation behavior and legacy webkit* types still apply).
// - Root tracking: computing "the root of X" for every path entry would be O(depth²). Walking
//   up through plain parent links keeps the same root, so it is recomputed only when the
//   path jumps (shadow root → host, slottable → assigned slot).
// - If the target's root is not a shadow root, it is a shadow-including inclusive ancestor of
//   every parent reached through "get the parent" (the walk never leaves its subtree before
//   reaching it, after which only a Window follows), so retargeting checks are skipped.

import {
  AT_TARGET,
  BUBBLING_PHASE,
  CAPTURING_PHASE,
  EF_BUBBLES,
  EF_CANCELED,
  EF_COMPOSED,
  EF_DISPATCH,
  EF_IN_PASSIVE_LISTENER,
  EF_MOUSE_EVENT,
  EF_SKIP_ACTIVATION,
  EF_STOP_IMMEDIATE,
  EF_STOP_PROPAGATION,
  EF_TOUCH_EVENT,
  EF_TRUSTED,
  NONE,
  PATH,
  PF_HAS_SHADOW_ADJUSTED_TARGET,
  PF_IN_SHADOW_TREE,
  PF_WINDOW,
  PF_ROOT_OF_CLOSED_TREE,
  PF_SLOT_IN_CLOSED_TREE,
  STRIDE,
  pathStack,
  type Event,
  exposedWindow,
  type EventState,
} from "./Event.ts";
import type { EventTarget } from "./EventTarget.ts";
import { mayHaveActivationBehavior, type ActivationTarget, type InputActivationState } from "./activation.ts";
import type { NodeImpl } from "../nodes/NodeImpl.ts";
import { DOCUMENT_NODE, ELEMENT_NODE, F_HAS_SHADOW, F_SHADOW_ROOT, TEXT_NODE } from "../nodes/constants.ts";
import { isShadowIncludingInclusiveAncestor, treeRoot } from "../nodes/traverse.ts";
import { reportException } from "./report.ts";
import {
  LISTENER_CAPTURE,
  LISTENER_ONCE,
  LISTENER_PASSIVE,
  LISTENER_REMOVED,
  firstListener,
  mayHaveCaptureListener,
  idForType,
  listenerSeqLimit,
  listenerAborted,
  removeListener,
  typeIdOf,
  type Listener,
  type ListenerType,
} from "./listeners.ts";
import { noteChangeDispatch } from "../html/forms/user-validity.ts";
import { $globalObject, $impl, $listeners, $shadowSeen, $window } from "../keys.ts";

type NodeLike = EventTarget & { [$impl]: NodeImpl };
type MaybeNode = EventTarget & { [$impl]?: NodeImpl };
type ShadowRootLike = { mode?: string };

// --- window.event ---------------------------------------------------------------------------
// https://html.spec.whatwg.org/#current-event — one value for the (single) current window.

let currentEvent: Event | undefined = undefined;

/** https://html.spec.whatwg.org/#dom-window-event — what `window.event` returns. */
export function getCurrentEvent(): Event | undefined {
  return currentEvent;
}

// --- post-dispatch hook (html top layer) ---------------------------------------------------

let postDispatchHook: ((event: Event, target: EventTarget) => void) | null = null;

/**
 * Installed by src/html/top-layer.ts once a document has a dialog or popover: called after
 * each dispatch with the original target, to run light dismiss for pointerdown/pointerup
 * (https://html.spec.whatwg.org/#run-light-dismiss-activities) and close requests for Escape
 * keydown (https://html.spec.whatwg.org/#close-requests). Null (no cost) until then.
 */
export function setPostDispatchHook(fn: ((event: Event, target: EventTarget) => void) | null): void {
  postDispatchHook = fn;
}

// --- slots ----------------------------------------------------------------------------------

let assignedSlotLookup: ((impl: NodeImpl) => EventTarget | null) | null = null;

/**
 * Installed by the shadow DOM implementation (dom-core) once slots exist: returns the
 * assigned slot of a slottable (Element/Text), or null. Until then no node is ever assigned
 * and the lookup costs nothing.
 * https://dom.spec.whatwg.org/#slotable-assigned-slot
 */
export function setAssignedSlotLookup(fn: ((impl: NodeImpl) => EventTarget | null) | null): void {
  assignedSlotLookup = fn;
}

/** Listener chains seen during capture, indexed by path offset. Cleared when dispatch returns. */
const HEADS: (Listener | undefined)[] = [];

function listenerHead(target: EventTarget, id: ListenerType): Listener | undefined {
  const slots = target[$listeners];
  return slots == null ? undefined : firstListener(slots, id);
}

// --- get the parent -------------------------------------------------------------------------

/**
 * "Get the parent" for a node whose NodeImpl is `impl`.
 * https://dom.spec.whatwg.org/#get-the-parent — Node: its assigned slot, if any, else its
 * parent; ShadowRoot: null for a non-composed event whose path started inside it, otherwise
 * its host. Document and Window override `_getTheParent` instead (see the header).
 * The caller's fast path handles the plain-parent case inline; this covers the rest.
 */
function nodeParentOf(impl: NodeImpl, event: Event): EventTarget | null {
  const parent = impl.parent;
  if (parent !== null) {
    if (
      (parent.flags & F_HAS_SHADOW) !== 0 &&
      assignedSlotLookup !== null &&
      (impl.type === ELEMENT_NODE || impl.type === TEXT_NODE)
    ) {
      const slot = assignedSlotLookup(impl);
      if (slot !== null) return slot;
    }
    return parent.node;
  }
  if ((impl.flags & F_SHADOW_ROOT) !== 0) {
    const s = event._s;
    if ((s.flags & EF_COMPOSED) === 0 && s.pathLength > 0) {
      const first = (PATH[s.pathStart] as MaybeNode)[$impl];
      if (first !== undefined && treeRoot(first) === impl) return null;
    }
    return impl.fragmentHost!.node;
  }
  return null;
}

/** `Node._getTheParent` delegates here (the dispatch algorithm itself inlines it). */
export function nodeGetTheParent(node: NodeLike, event: Event): EventTarget | null {
  return nodeParentOf(node[$impl], event);
}

/** Whether retargeting `a` can ever change it (it is a node in a shadow tree). */
function inShadowTree(a: EventTarget | null): boolean {
  if (a === null) return false;
  const impl = (a as MaybeNode)[$impl];
  return impl !== undefined && (treeRoot(impl).flags & F_SHADOW_ROOT) !== 0;
}

/** https://dom.spec.whatwg.org/#retarget */
export function retarget(a: EventTarget | null, b: EventTarget): EventTarget | null {
  for (;;) {
    if (a === null) return null;
    const ai = (a as MaybeNode)[$impl];
    if (ai === undefined) return a;
    const root = treeRoot(ai);
    if ((root.flags & F_SHADOW_ROOT) === 0) return a;
    const bi = (b as MaybeNode)[$impl];
    if (bi !== undefined && isShadowIncludingInclusiveAncestor(root, bi)) return a;
    a = root.fragmentHost!.node;
  }
}

function retargetList(list: EventTarget[], b: EventTarget): EventTarget[] {
  const out: EventTarget[] = [];
  for (let i = 0; i < list.length; i++) out.push(retarget(list[i], b)!);
  return out;
}

/** A Window (its `[$globalObject]` field is null until installed); checked only for non-node targets. */
function isWindowInstance(t: EventTarget): boolean {
  return (t as unknown as { [$globalObject]?: unknown })[$globalObject] !== undefined;
}

/**
 * https://dom.spec.whatwg.org/#eventtarget-activation-behavior — `impl` is `t`'s NodeImpl (a
 * non-node target never has activation behavior). The string-keyed hook is read only on the
 * element tags that implement it (activation.ts).
 */
function hasActivationBehavior(t: EventTarget, impl: NodeImpl | undefined): boolean {
  return (
    impl !== undefined && mayHaveActivationBehavior(impl.tag) && (t as ActivationTarget)._hasActivationBehavior === true
  );
}

/** https://dom.spec.whatwg.org/#concept-event-path-append */
function appendToEventPath(
  item: EventTarget,
  shadowAdjustedTarget: EventTarget | null,
  relatedTarget: EventTarget | null,
  touchTargets: EventTarget[] | null,
  root: NodeImpl | null,
  flags: number,
): void {
  const o = pathStack.top;
  if (root !== null && (root.flags & F_SHADOW_ROOT) !== 0) {
    flags |= PF_IN_SHADOW_TREE;
    if (item === root.node && (item as unknown as ShadowRootLike).mode === "closed") flags |= PF_ROOT_OF_CLOSED_TREE;
  }
  PATH[o] = item;
  if (shadowAdjustedTarget !== null) {
    flags |= PF_HAS_SHADOW_ADJUSTED_TARGET;
    PATH[o + 1] = shadowAdjustedTarget;
  } else {
    PATH[o + 1] = PATH[o + 1 - STRIDE];
  }
  PATH[o + 2] = relatedTarget;
  PATH[o + 3] = touchTargets;
  PATH[o + 4] = flags;
  pathStack.top = o + STRIDE;
}

/** Steps 6.3–6.9 for paths that may cross shadow boundaries, touches and non-node targets. */
function buildRetargetedPath(
  event: Event,
  s: EventState,
  item: EventTarget,
  impl: NodeImpl | undefined,
  targetOverride: EventTarget,
  related: EventTarget | null,
  retargetRelated: boolean,
  touches: EventTarget[] | null,
  findActivation: boolean,
): EventTarget | null {
  let root = impl === undefined ? null : treeRoot(impl);
  let targetRoot = root;
  const windowTarget = impl === undefined && isWindowInstance(item);
  let touchTargets = touches === null ? null : retargetList(touches, item);
  appendToEventPath(
    item,
    windowTarget ? exposedWindow(item) : targetOverride,
    related,
    touchTargets,
    root,
    windowTarget ? PF_WINDOW : 0,
  );
  s.pathLength = 1; // nodeParentOf checks for a non-empty path at a shadow root.
  const bubbles = (s.flags & EF_BUBBLES) !== 0;
  let activation: EventTarget | null = null;
  for (;;) {
    // Ordinary parent links preserve the root, effective target and all retargeted values.
    const parent = impl?.parent;
    let next: EventTarget;
    let nextImpl: NodeImpl | undefined;
    let flags = 0;
    let adjusted: EventTarget | null = null;
    if (parent != null && (parent.flags & F_HAS_SHADOW) === 0) {
      nextImpl = parent;
      next = parent.node;
    } else {
      const candidate =
        impl === undefined || impl.type === DOCUMENT_NODE ? item._getTheParent(event) : nodeParentOf(impl, event);
      if (candidate === null) break;
      next = candidate;
      nextImpl = (next as MaybeNode)[$impl];
      if (nextImpl === undefined || nextImpl !== parent) {
        root = nextImpl === undefined ? null : treeRoot(nextImpl);
        // A jump from a host's child to its assigned slot is the only way into a closed tree.
        if (
          parent != null &&
          root !== null &&
          (root.flags & F_SHADOW_ROOT) !== 0 &&
          (root.node as unknown as ShadowRootLike).mode === "closed"
        )
          flags |= PF_SLOT_IN_CLOSED_TREE;
        if (nextImpl === undefined && isWindowInstance(next)) flags |= PF_WINDOW;
        if (retargetRelated) related = retarget(s.relatedTarget, next);
        if (touches !== null) touchTargets = retargetList(touches, next);
        // Steps 6.9.5–6.9.7. A light root stays an ancestor throughout the walk.
        if (
          nextImpl !== undefined &&
          targetRoot !== root &&
          (targetRoot === null ||
            ((targetRoot.flags & F_SHADOW_ROOT) !== 0 && !isShadowIncludingInclusiveAncestor(targetRoot, nextImpl)))
        ) {
          if (next === related) break;
          adjusted = next;
          targetRoot = root;
        }
      }
    }
    if (
      findActivation &&
      activation === null &&
      (bubbles || adjusted !== null) &&
      hasActivationBehavior(next, nextImpl)
    )
      activation = next;
    appendToEventPath(next, adjusted, related, touchTargets, root, flags);
    item = next;
    impl = nextImpl;
  }
  return activation;
}

/** Steps 6.3 and 6.8–6.9 without shadow roots. Only invocation targets and flags
 * vary along the path. Leave the three retargeting slots null throughout. */
function buildLightPath(
  node: NodeImpl,
  target: EventTarget,
  type: string,
  findActivation: boolean,
): EventTarget | null {
  let top = pathStack.top;
  let capacity = PATH.length;
  if (top === capacity) capacity = growPath(top);
  PATH[top] = target;
  PATH[top + 4] = PF_HAS_SHADOW_ADJUSTED_TARGET;
  top += STRIDE;
  let activation: EventTarget | null = null;
  while (node.parent !== null) {
    node = node.parent;
    const item = node.node;
    if (findActivation && activation === null && hasActivationBehavior(item, node)) activation = item;
    if (top === capacity) capacity = growPath(top);
    PATH[top] = item;
    PATH[top + 4] = 0;
    top += STRIDE;
  }
  if (node.type === DOCUMENT_NODE && type !== "load") {
    const win = (node.node as unknown as { [$window]: EventTarget | null })[$window];
    if (win !== null) {
      if (top === capacity) growPath(top);
      PATH[top] = win;
      PATH[top + 4] = PF_WINDOW;
      top += STRIDE;
    }
  }
  pathStack.top = top;
  return activation;
}

/** Extends `PATH` with nulls, so slots a light struct does not write read as null. */
function growPath(top: number): number {
  const length = Math.max(16 * STRIDE, top * 2);
  while (PATH.length < length) PATH.push(null);
  return length;
}

/**
 * https://dom.spec.whatwg.org/#concept-event-dispatch
 * Returns false if the event was canceled. Callers set isTrusted beforehand
 * (`dispatchEvent` clears it; user-agent dispatches use `fireAnEvent` / `setTrusted`).
 */
export function dispatch(event: Event, target: EventTarget, legacyTargetOverride = false): boolean {
  return dispatchWithState(event, event._s, target, legacyTargetOverride);
}

/** @internal Dispatch with an already-extracted EventState (avoids a second `_s` getter read). */
export function dispatchWithState(
  event: Event,
  s: EventState,
  target: EventTarget,
  legacyTargetOverride: boolean,
): boolean {
  // Step 1.
  s.flags |= EF_DISPATCH;
  // Step 2.
  const targetOverride = legacyTargetOverride
    ? ((target as unknown as { document: EventTarget }).document ?? target)
    : target;
  // Step 3.
  let activationTarget: EventTarget | null = null;
  let activationState: InputActivationState | undefined;
  // Step 4.
  const noShadow = assignedSlotLookup === null;
  const eventRelatedTarget = s.relatedTarget;
  const relatedSlow = !noShadow && inShadowTree(eventRelatedTarget);
  const relatedTarget = relatedSlow ? retarget(eventRelatedTarget, target) : eventRelatedTarget;
  // Step 5.
  let clearTargets = false;
  const base = pathStack.top;
  let light = false;
  try {
    // Step 6.
    if (target !== relatedTarget || target === eventRelatedTarget) {
      const touchList =
        (s.flags & EF_TOUCH_EVENT) !== 0
          ? (event as unknown as { _touchTargetList(): EventTarget[] })._touchTargetList()
          : null;
      s.pathStart = base;
      s.pathLength = 0;
      const targetImpl = (target as MaybeNode)[$impl];
      // Steps 6.4-6.5.
      const isActivationEvent =
        (s.flags & (EF_MOUSE_EVENT | EF_SKIP_ACTIVATION)) === EF_MOUSE_EVENT && s.type === "click";
      const bubbles = (s.flags & EF_BUBBLES) !== 0;
      if (isActivationEvent && hasActivationBehavior(target, targetImpl)) activationTarget = target;
      // A `change` dispatched at a form control sets its user validity (html/forms/user-validity.ts)
      // before any listener runs; it used to ride on the control's "get the parent" (step 6.8).
      if (targetImpl !== undefined && s.type === "change") noteChangeDispatch(targetImpl);
      // Offset of the last struct with a shadow-adjusted target (clearTargetsStruct, step 6.10).
      let lastShadowAdjusted = base;
      const findActivation = isActivationEvent && activationTarget === null;
      // A shadow root in a different window need not slow this document down.
      // A related target can belong to another tree, so check it independently.
      if (
        targetImpl !== undefined &&
        (noShadow || !targetImpl.doc[$shadowSeen]) &&
        !relatedSlow &&
        touchList === null
      ) {
        light = true;
        const ancestor = buildLightPath(targetImpl, target, s.type, findActivation && bubbles);
        activationTarget ??= ancestor;
      } else {
        const ancestor = buildRetargetedPath(
          event,
          s,
          target,
          targetImpl,
          targetOverride,
          relatedTarget,
          relatedSlow,
          touchList,
          findActivation,
        );
        activationTarget ??= ancestor;
        // Steps 6.10–6.11. Only a boundary crossing can change the effective target.
        lastShadowAdjusted = lastTargetOffset(base, pathStack.top);
        clearTargets = !noShadow && shouldClearTargets(lastShadowAdjusted);
      }
      const end = pathStack.top;
      // Nothing reads the count while the path is built (`pathLength` stays 1, non-empty, for
      // the shadow-root check in nodeParentOf); composedPath() needs it right from here on.
      s.pathLength = (end - base) / STRIDE;
      // Step 6.12.
      if (activationTarget !== null)
        activationState = (activationTarget as ActivationTarget)._legacyPreActivationBehavior?.();
      if (light) s.target = targetOverride;
      propagate(event, s, base, end, lastShadowAdjusted, bubbles);
      // The last struct the bubbling pass visits (invoke steps 1-3, applied lazily — see the
      // header): the top of the path when the event bubbles, else the last struct with a
      // shadow-adjusted target.
      if (!light) applyTargets(s, bubbles ? end - STRIDE : lastShadowAdjusted);
    }
  } finally {
    // Pop this dispatch's structs, clearing only the references we wrote.
    for (let o = base, end = pathStack.top; o < end; o += STRIDE) {
      PATH[o] = null;
      if (!light) {
        PATH[o + 1] = null;
        PATH[o + 2] = null;
        PATH[o + 3] = null;
      }
    }
    pathStack.top = base;
    // Steps 7-10.
    s.eventPhase = NONE;
    s.currentTarget = null;
    s.pathStart = -1;
    s.pathLength = 0;
    s.flags &= ~(EF_DISPATCH | EF_STOP_PROPAGATION | EF_STOP_IMMEDIATE | EF_IN_PASSIVE_LISTENER);
  }
  // Step 11.
  if (clearTargets) {
    s.target = null;
    s.relatedTarget = null;
    s.touchTargets = null;
  }
  // Step 12.
  if (activationTarget !== null) {
    const at = activationTarget as ActivationTarget;
    if ((s.flags & EF_CANCELED) === 0) at._activationBehavior?.(event, activationState);
    else at._legacyCanceledActivationBehavior?.(activationState);
  }
  if (postDispatchHook !== null) postDispatchHook(event, target);
  // Step 13.
  return (s.flags & EF_CANCELED) === 0;
}

/** The last path entry with a shadow-adjusted target (dispatch step 6.10). */
function lastTargetOffset(base: number, end: number): number {
  if (PATH[base + 1] === PATH[end - STRIDE + 1]) return base;
  let o = end - STRIDE;
  while (((PATH[o + 4] as number) & PF_HAS_SHADOW_ADJUSTED_TARGET) === 0) o -= STRIDE;
  return o;
}

function shouldClearTargets(o: number): boolean {
  if (((PATH[o + 4] as number) & PF_IN_SHADOW_TREE) !== 0) return true;
  if (inShadowTree(PATH[o + 2] as EventTarget | null)) return true;
  const touches = PATH[o + 3] as EventTarget[] | null;
  if (touches !== null) {
    for (let i = 0; i < touches.length; i++) if (inShadowTree(touches[i])) return true;
  }
  return false;
}

/** Invoke steps 1–3. A light path sets the same targets once before propagation. */
function applyTargets(s: EventState, o: number): void {
  const target = PATH[o + 1] as EventTarget | null;
  if (target === null) return;
  s.target = target;
  s.relatedTarget = PATH[o + 2] as EventTarget | null;
  s.touchTargets = PATH[o + 3] as EventTarget[] | null;
}

/** Dispatch steps 6.13–6.14. Nested dispatches have disjoint path offsets. */
function propagate(event: Event, s: EventState, base: number, end: number, lastTarget: number, bubbles: boolean): void {
  // Resolved once for the whole path (listeners.ts: slots are indexed by type id). -1 means
  // no target anywhere listens for the type: nothing to invoke unless a legacy webkit* alias
  // of a trusted event's type is listened for.
  let id = typeIdOf(s.type);
  const legacy = (s.flags & EF_TRUSTED) === 0 ? null : legacyType(s.type);
  // A legacy handler can register the unprefixed type during capture.
  if (id === -1 && legacy !== null && typeIdOf(legacy) !== -1) id = idForType(s.type);
  if (id === -1) return;

  // Removals mark the existing chain. Only an addition can require a fresh
  // lookup during bubbling, including additions by earlier bubble listeners.
  const seq = listenerSeqLimit();
  let first = end;
  let last = -1;
  try {
    for (let o = end - STRIDE; o >= base; o -= STRIDE) {
      const slots = (PATH[o] as EventTarget)[$listeners];
      const head = slots == null ? undefined : firstListener(slots, id);
      if (head !== undefined) {
        HEADS[o] = head;
        first = o;
        if (last === -1) last = o;
        // Legacy events need innerInvoke's "found" check for the alias.
        if (legacy === null && !mayHaveCaptureListener(slots!, head)) continue;
      } else if (legacy === null) {
        continue;
      }
      invoke(event, s, o, head, CAPTURING_PHASE, legacy);
      if ((s.flags & EF_STOP_PROPAGATION) !== 0) return;
    }

    // The usual React event has a single listener chain on the root container.
    // Start there and stop after it unless a listener registered another chain.
    const limit = bubbles ? end : lastTarget + STRIDE;
    const start = legacy === null && listenerSeqLimit() === seq ? first : base;
    for (let o = start; o < limit; o += STRIDE) {
      const reuse = listenerSeqLimit() === seq;
      if (reuse && legacy === null && o > last) break;
      if (!bubbles && ((PATH[o + 4] as number) & PF_HAS_SHADOW_ADJUSTED_TARGET) === 0) continue;
      const head = reuse ? HEADS[o] : listenerHead(PATH[o] as EventTarget, id);
      if (head === undefined && legacy === null) continue;
      invoke(event, s, o, head, BUBBLING_PHASE, legacy);
      if ((s.flags & EF_STOP_PROPAGATION) !== 0) return;
    }
  } finally {
    for (let o = first; o <= last; o += STRIDE) HEADS[o] = undefined;
  }
}

// https://dom.spec.whatwg.org/#concept-event-listener-invoke step 8 (legacy pre-fixed types).
function legacyType(type: string): string | null {
  switch (type) {
    case "animationend":
      return "webkitAnimationEnd";
    case "animationiteration":
      return "webkitAnimationIteration";
    case "animationstart":
      return "webkitAnimationStart";
    case "transitionend":
      return "webkitTransitionEnd";
    default:
      return null;
  }
}

/** https://dom.spec.whatwg.org/#concept-event-listener-invoke */
function invoke(
  event: Event,
  s: EventState,
  o: number,
  head: Listener | undefined,
  phase: number,
  legacy: string | null,
): void {
  const item = PATH[o] as EventTarget;
  // Steps 1-3.
  applyTargets(s, o);
  // Step 4.
  if ((s.flags & EF_STOP_PROPAGATION) !== 0) return;
  // Step 5.
  const f = PATH[o + 4] as number;
  s.eventPhase = (f & PF_HAS_SHADOW_ADJUSTED_TARGET) !== 0 ? AT_TARGET : phase;
  const currentTarget = (f & PF_WINDOW) !== 0 ? exposedWindow(item) : item;
  s.currentTarget = currentTarget;
  const inShadow = (f & PF_IN_SHADOW_TREE) !== 0;
  // Steps 6-7.
  const found = head !== undefined && innerInvoke(event, s, item, currentTarget, head, phase, inShadow);
  // Step 8.
  if (!found && legacy !== null) {
    const legacyHead = listenerHead(item, typeIdOf(legacy));
    if (legacyHead === undefined) return;
    const type = s.type;
    s.type = legacy;
    try {
      innerInvoke(event, s, item, currentTarget, legacyHead, phase, inShadow);
    } finally {
      s.type = type;
    }
  }
}

/**
 * https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke — `item` holds the listeners;
 * `currentTarget` is what script sees (the installed global for a Window item).
 */
function innerInvoke(
  event: Event,
  s: EventState,
  item: EventTarget,
  currentTarget: EventTarget,
  head: Listener,
  phase: number,
  inShadow: boolean,
): boolean {
  let found = false;
  // Step 1's clone: the chain up to the first listener added from here on (see listeners.ts).
  const limit = listenerSeqLimit();
  for (let listener: Listener | null = head; listener !== null && listener.seq < limit; listener = listener.next) {
    const flags = listener.flags;
    // Step 2.1-2.3.
    if ((flags & LISTENER_REMOVED) !== 0 || listenerAborted(listener)) continue;
    found = true;
    // Step 2.4.
    if ((flags & LISTENER_CAPTURE) !== 0 ? phase !== CAPTURING_PHASE : phase === CAPTURING_PHASE) continue;
    // Step 2.5.
    if ((flags & LISTENER_ONCE) !== 0) removeListener(item, listener);
    // Steps 2.6-2.8: window.event.
    const previousEvent = currentEvent;
    if (!inShadow) currentEvent = event;
    // Step 2.9.
    if ((flags & LISTENER_PASSIVE) !== 0) s.flags |= EF_IN_PASSIVE_LISTENER;
    // Step 2.10.
    const callback = listener.callback;
    try {
      if (typeof callback === "function") callback.call(currentTarget, event);
      else {
        const handleEvent = callback.handleEvent;
        if (typeof handleEvent !== "function")
          throw new TypeError("The provided callback is not a function and has no callable 'handleEvent' property.");
        handleEvent.call(callback, event);
      }
    } catch (error) {
      reportException(error, item);
    }
    // Steps 2.11-2.12.
    s.flags &= ~EF_IN_PASSIVE_LISTENER;
    currentEvent = previousEvent;
    // Step 2.13.
    if ((s.flags & EF_STOP_IMMEDIATE) !== 0) break;
  }
  return found;
}
