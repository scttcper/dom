// UI-side value and selection internals for user-event.
//
// Upstream @testing-library/user-event patches `value`/`setSelectionRange` on each element to
// tell user edits from script assignments ("UI value", "UI selection"). Here the elements
// expose that state directly, so user-event can:
//
//   setUIValue(input, "1e")   // what the user typed; value sanitizes to "", badInput = true
//   getUIValue(input)         // "1e" (falls back to .value)
//   setUISelection(el, 1, 3)  // caret/selection, also for email/number inputs whose
//   getUISelection(el)        //   selection APIs throw
//
// UI writes never go through the instance `value` property, so React's `_valueTracker` (which
// wraps that property) still sees the old value and `onChange` fires on the next input event.
// A script assignment to `value` clears the UI value, as in upstream user-event.

import type { Element } from "../../nodes/Element.ts";
import type { NodeImpl } from "../../nodes/NodeImpl.ts";
import { T } from "../../nodes/tags.ts";
import { I_EMAIL, MODE_VALUE, inputType, isTextualType, valueMode } from "./input-type.ts";
import { normalizeNewlines } from "./common.ts";
import { sanitizeValue, type HTMLInputElement } from "./HTMLInputElement.ts";
import type { HTMLTextAreaElement } from "./HTMLTextAreaElement.ts";
import type { ControlState } from "./control-state.ts";
import { $control, $impl, $version } from "../../keys.ts";

type El = Element | NodeImpl;

function implOf(el: El): NodeImpl {
  return (el as Element)[$impl] ?? (el as NodeImpl);
}

/** The value as the user sees it (raw typed text), falling back to `.value`. */
export function getUIValue(el: El): string {
  const impl = implOf(el);
  if (impl.tag === T.input) {
    const input = impl.node as HTMLInputElement;
    return input[$control].uiValue ?? input.value;
  }
  if (impl.tag === T.textarea) return (impl.node as HTMLTextAreaElement).value;
  return "";
}

/**
 * Set the value as a user edit: sanitizes like the browser, marks the value dirty and
 * "last changed by a user edit" (tooLong/tooShort apply), records badInput when the typed text
 * cannot be represented (e.g. "1e" in a number field). Does not fire events.
 */
export function setUIValue(el: El, value: string): void {
  const impl = implOf(el);
  if (impl.tag === T.input) {
    const input = impl.node as HTMLInputElement;
    const type = inputType(impl);
    if (valueMode(type) !== MODE_VALUE) return;
    const sanitized = sanitizeValue(type, value, impl);
    impl.doc[$version]++;
    input[$control].value = sanitized;
    input[$control].dirtyValue = true;
    input[$control].userEdited = true;
    input[$control].uiValue = sanitized === value ? null : value;
    input[$control].badInput = sanitized === "" && value !== "" && type !== I_EMAIL && !isTextualType(type);
    const len = value.length;
    if (input[$control].selStart > len) input[$control].selStart = len;
    if (input[$control].selEnd > len) input[$control].selEnd = len;
    return;
  }
  if (impl.tag === T.textarea) {
    const ta = impl.node as HTMLTextAreaElement;
    impl.doc[$version]++;
    ta[$control].value = normalizeNewlines(value);
    ta[$control].dirtyValue = true;
    ta[$control].userEdited = true;
  }
}

/** Forget the UI value (the next getUIValue returns `.value`). */
export function clearUIValue(el: El): void {
  const impl = implOf(el);
  if (impl.tag === T.input) {
    const input = impl.node as HTMLInputElement;
    input[$control].uiValue = null;
    input[$control].badInput = false;
  }
}

export interface UISelection {
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
}

/** The caret/selection inside an input or textarea (works for every value-mode input type). */
export function getUISelection(el: El): UISelection {
  const impl = implOf(el);
  const host = impl.node as unknown as { [$control]: ControlState };
  const len = getUIValue(el).length;
  return {
    start: Math.min(host[$control].selStart, len),
    end: Math.min(host[$control].selEnd, len),
    direction: host[$control].selDir,
  };
}

/** Set the caret/selection as the user would (no exceptions for email/number inputs). */
export function setUISelection(
  el: El,
  start: number,
  end: number = start,
  direction: UISelection["direction"] = "none",
): void {
  const impl = implOf(el);
  if (impl.tag !== T.input && impl.tag !== T.textarea) return;
  const host = impl.node as unknown as { [$control]: ControlState };
  const len = getUIValue(el).length;
  let s = Math.max(0, Math.min(start, end));
  let e = Math.max(start, end);
  if (e > len) e = len;
  if (s > e) s = e;
  host[$control].selStart = s;
  host[$control].selEnd = e;
  host[$control].selDir = direction;
}
