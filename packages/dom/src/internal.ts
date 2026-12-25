// Internal API for sibling packages (@ctrl/dom/aria, @ctrl/dom/testing-library, @ctrl/dom/user-event,
// @ctrl/dom/jest-dom, @ctrl/dom/vitest-environment). Not for end users: no stability guarantees.
//
// Everything here works on NodeImpl (see nodes/NodeImpl.ts). Prefer these over the public DOM
// API in hot paths: they are monomorphic and allocation-free.
//
// Export a name only once a sibling package or a test reads it: every export stays in the bundle
// and its bridge, and hides unused code from knip.

import "./index.ts";

export {
  ELEMENT_NODE,
  TEXT_NODE,
  CDATA_SECTION_NODE,
  COMMENT_NODE,
  DOCUMENT_NODE,
  DOCUMENT_FRAGMENT_NODE,
  DOCUMENT_POSITION_DISCONNECTED,
  DOCUMENT_POSITION_PRECEDING,
  DOCUMENT_POSITION_FOLLOWING,
  DOCUMENT_POSITION_CONTAINS,
  DOCUMENT_POSITION_CONTAINED_BY,
  DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC,
  HTML_NS,
  SVG_NS,
  F_CONNECTED,
  F_HTML,
  F_ARIA_ATTRS,
  F_DATA_ATTRS,
  F_TABINDEX_ATTR,
  F_CONTENTEDITABLE_ATTR,
  F_INERT_ATTR,
  F_ROLE_ATTR,
  F_HIDDEN_OR_POPOVER,
} from "./nodes/constants.ts";
export { hasAsciiWhitespace } from "./ascii.ts";
export { NodeImpl, AttrRecord } from "./nodes/NodeImpl.ts";
import type { NodeImpl as NodeImplType } from "./nodes/NodeImpl.ts";
export { NodeCache, nodeCache, Q_CHAIN_CHECKED, Q_CHAIN_HIDDEN } from "./nodes/cache.ts";
export { derivedCache } from "./nodes/derived.ts";
export { T, TAG_COUNT, tagId, tagName, valuesByTag } from "./nodes/tags.ts";
export {
  nextInTree,
  nextSkippingChildren,
  nextElementInTree,
  elementByIdInRoot,
  indexIds,
  firstElementChild,
  lastElementChild,
  nextElementSibling,
  treeRoot,
  isInclusiveAncestor,
  indexOf,
} from "./nodes/traverse.ts";
export {
  attr,
  ariaAttr,
  prefixFlag,
  getAttribute,
  setAttribute,
  removeAttribute,
  asciiLowercase,
  syncStyleAttribute,
} from "./nodes/attributes.ts";
import { classTokens as sharedClassTokens } from "./nodes/attributes.ts";
/** Mutable snapshot for sibling packages. The selector and cascade paths share read-only tokens. */
export function classTokens(el: NodeImplType): string[] {
  return sharedClassTokens(el).slice();
}
export { matches, closest, querySelector, querySelectorAll, indexedDescendantById } from "./selectors/index.ts";
export { serializeIdentifier } from "./selectors/serialize.ts";
export { outerHTMLExceeds } from "./serializer/index.ts";
export { suppressActivation } from "./events/Event.ts";

// --- window area ---
export { windowHooks, type WindowHooks, type MediaFeatureEnvironment } from "./window/hooks.ts";
export { createFileList } from "./window/FileList.ts";
export { mediaEnvironment } from "./window/media.ts";
export { captureInterfaceBaseline, guardInterfaceDefinitions, restoreInterfaces } from "./window/isolation.ts";
export {
  COMPAT,
  deferredCompatMembers,
  type CompatEntry,
  type CompatOption,
  type CompatProfile,
} from "./window/compat.ts";
export { trackGlobalTimers } from "./window/timers.ts";
export {
  VirtualClock,
  VirtualTimeout,
  installClock,
  clockStats,
  realNow,
  loopTurn,
  yieldZeroDelay,
  YIELD_IDLE,
  YIELD_TIMER,
  YIELD_BEHIND_IMMEDIATES,
  type YieldEnd,
  canSkipZeroDelayWait,
  foreignImmediatesPending,
  isClockTimer,
  skipIdleTime,
  skipZeroDelayWait,
  virtualDate,
  type InstalledClock,
  type VirtualClockOptions,
} from "./window/clock.ts";
export {
  FAILURE_CHANNEL,
  describeCall,
  describeNode,
  quote,
  setFailureSnapshot,
  setNodeDescriber,
  subscribeTestFailures,
  tracePromise,
  traceSync,
  tracing,
  type SpanContext,
} from "./trace.ts";

// --- events area ---
export { dispatch } from "./events/dispatch.ts";
export { fireAnEvent, dispatchTrusted } from "./events/fire.ts";
export { Event as NativeEvent, setTrusted } from "./events/Event.ts";
export {
  FocusEvent as NativeFocusEvent,
  ClipboardEvent as NativeClipboardEvent,
  MouseEvent as NativeMouseEvent,
  PointerEvent as NativePointerEvent,
  KeyboardEvent as NativeKeyboardEvent,
  InputEvent as NativeInputEvent,
  createFastMouseEvent,
  createFastPointerEvent,
  createFastKeyboardEvent,
  createFastInputEvent,
} from "./events/UIEvents.ts";
export { setUncaughtExceptionHandler, type UncaughtExceptionHandler } from "./events/report.ts";
export {
  setNotImplementedHandler,
  type NotImplementedError,
  type NotImplementedHandler,
} from "./window/not-implemented.ts";
export { createEvent } from "./events/createEvent.ts";
export { listenerCount, reusableElement } from "./events/listeners.ts";
export { registerTestHooks, resetWindowBetweenFiles, testHooks, type TestLibraryHooks } from "./window/file-reset.ts";
export type { ActivationTarget } from "./events/activation.ts";

// --- dom-core ---

export { type ElementFilter } from "./collections/HTMLCollection.ts";
export { type IndexGetterTable } from "./collections/indexed.ts";

export { liveRangeCount, retireLiveRange } from "./traversal/live.ts";
export { assignedNodes, assignedSlot } from "./nodes/slots.ts";
export { getElementsByTagName, getElementsByTagNameNS, getElementsByClassName } from "./nodes/Element.ts";

export { splitText } from "./nodes/character-data.ts";

// --- forms area (html/forms) ---
export { inputType, INPUT_TYPE_NAMES } from "./html/forms/input-type.ts";
export {
  isDisabled,
  isEnabled,
  isRequired,
  isValid,
  isInvalid,
  isChecked,
  controlValue,
  inputChecked,
  inputIndeterminate,
  optionSelected,
} from "./html/forms/state.ts";
export { labelMapForTree, labelsFor, isLabelable } from "./html/forms/form-associated.ts";
export { listOfOptions } from "./html/forms/collections.ts";
export { implicitSubmission } from "./html/forms/form-submission.ts";
export {
  getUIValue,
  setUIValue,
  clearUIValue,
  getUISelection,
  setUISelection,
  type UISelection,
} from "./html/forms/ui.ts";

// --- css area (fast style queries; see src/css/internal.ts) ---
export * from "./css/internal.ts";

// --- html-dom area (ARIA element reflection: explicitly set aria-labelledby/... references) ---

export {
  $block,
  $cookies,
  $css,
  $tableCollapseTagSeen,
  $disabledFieldsetSeen,
  $impl,
  $kind,
  $listeners,
  $name,
  $ranges,
  $styleVersion,
  $version,
  $window,
} from "./keys.ts";

// --- user-replaced window.getComputedStyle ---
//
// Stock Testing Library, dom-accessibility-api, user-event and jest-dom read styles through
// `element.ownerDocument.defaultView.getComputedStyle`, so test setups that replace it (Sentry:
// `window.getComputedStyle = el => el.style`, to skip jsdom's cascade) change what they see.
// Our upper layers read the cascade directly (css/internal.ts, aria's caches); they call this
// once per query/call and, when it returns a function, read styles through it exactly where
// the stock package calls getComputedStyle. Returns null while the window's own implementation
// is in place (the fast path stays at one property read + identity check).

import { Window } from "./window/Window.ts";
import { installedWindowMethods } from "./window/host-originals.ts";
import type { Element } from "./nodes/Element.ts";
import type { CSSStyleDeclaration } from "./css/CSSStyleDeclaration.ts";

/** A user-installed `getComputedStyle`, bound to its window (called like `window.getComputedStyle(el)`). */
export type ComputedStyleOverride = (element: Element, pseudoElement?: string) => CSSStyleDeclaration;

const OWN_GET_COMPUTED_STYLE: unknown = Window.prototype.getComputedStyle;

// One-entry memo: (view, function) -> bound override. All weak: the function closes over its test
// file's realm and the bound copy over the window, so a strong reference would keep a finished
// file's realm alive in a reused worker until another file replaced getComputedStyle.
let memoView: WeakRef<object> | null = null;
let memoFn: WeakRef<object> | null = null;
let memoResult: WeakRef<ComputedStyleOverride> | null = null;

/**
 * The user-replaced `getComputedStyle` of `node`'s window (`ownerDocument.defaultView`), bound
 * to that window, or null when it is @ctrl/dom's own (the prototype method, or the bound copy
 * installGlobals put on a host global) or there is no window / no function.
 */
export function getComputedStyleOverride(node: NodeImplType): ComputedStyleOverride | null {
  const view = node.doc.defaultView as unknown as Record<string, unknown> | null;
  if (view === null || view === undefined) return null;
  const fn = view.getComputedStyle;
  if (fn === OWN_GET_COMPUTED_STYLE || typeof fn !== "function" || installedWindowMethods.has(fn)) return null;
  if (memoFn?.deref() === fn && memoView?.deref() === view) {
    const memo = memoResult!.deref();
    if (memo !== undefined) return memo;
  }
  const result = (fn as (...args: unknown[]) => unknown).bind(view) as ComputedStyleOverride;
  memoView = new WeakRef(view);
  memoFn = new WeakRef(fn);
  memoResult = new WeakRef(result);
  return result;
}

export {
  DOM_MODULES,
  publishDomModules,
  resolveTimeSkip,
  defineLazyGlobal,
  bridgeErrorRealms,
  reportUncaughtToHost,
  forwardNotImplemented,
} from "./window/environment.ts";

// --- modifier key bitmask constants (events/UIEvents.ts, shared with @ctrl/dom/user-event) ---
export {
  M_CTRL,
  M_SHIFT,
  M_ALT,
  M_META,
  M_ALT_GRAPH,
  M_CAPS_LOCK,
  M_FN,
  M_FN_LOCK,
  M_NUM_LOCK,
  M_SCROLL_LOCK,
  M_SYMBOL,
  M_SYMBOL_LOCK,
} from "./events/UIEvents.ts";

import { activeObservers, subtreeObservers } from "./observers/queue.ts";
export const getActiveObservers = (): number => activeObservers;
export const getSubtreeObservers = (): number => subtreeObservers;
export { boxOf } from "./css/layout.ts";

// --- fake timer detection / advancing (shared by testing-library and react; realm-safe) ---
type FakeJestLike = { advanceTimersByTime?: (ms: number) => void } | null | undefined;
type FakeTimerFn = { _isMockFunction?: unknown; clock?: { tick?: (ms: number) => void } } | undefined;

export function areFakeTimersEnabled(jestRef: FakeJestLike, g: Record<string, unknown>): boolean {
  const st = g.setTimeout as FakeTimerFn;
  if (st == null) return false;
  if (jestRef != null) return st._isMockFunction === true || Object.hasOwn(st, "clock");
  return st.clock != null && typeof st.clock.tick === "function";
}

export function advanceFakeTimers(jestRef: FakeJestLike, g: Record<string, unknown>, ms: number): void {
  if (jestRef != null && typeof jestRef.advanceTimersByTime === "function") {
    jestRef.advanceTimersByTime(ms);
    return;
  }
  const vi = g.vi as { advanceTimersByTime?: (ms: number) => void; isFakeTimers?: () => boolean } | null | undefined;
  if (
    vi != null &&
    typeof vi.advanceTimersByTime === "function" &&
    typeof vi.isFakeTimers === "function" &&
    vi.isFakeTimers()
  ) {
    vi.advanceTimersByTime(ms);
    return;
  }
  const clock = (g.setTimeout as FakeTimerFn)?.clock;
  if (typeof clock?.tick === "function") clock.tick(ms);
}
