// Form-control state reads (input type, value, checkedness, selectedness, labels).
//
// Specs:
//   https://html.spec.whatwg.org/multipage/input.html#attr-input-type
//   https://html.spec.whatwg.org/multipage/form-elements.html#concept-select-option-list
//   https://html.spec.whatwg.org/multipage/form-elements.html#concept-option-selectedness
//   https://html.spec.whatwg.org/multipage/forms.html#category-label
//   https://html.spec.whatwg.org/multipage/forms.html#labeled-control

import {
  INPUT_TYPE_NAMES,
  attr,
  controlValue,
  inputChecked as checkedness,
  inputIndeterminate as indeterminate,
  inputType as domInputType,
  isLabelable,
  labelsFor,
  listOfOptions,
  optionSelected,
  type NodeImpl,
} from "@ctrl/dom/internal";

export { labelMapForTree } from "@ctrl/dom/internal";
export { checkedness, controlValue, indeterminate, isLabelable, optionSelected };

/** Canonical `type` IDL value of an HTML input: https://html.spec.whatwg.org/multipage/input.html#attr-input-type */
export function inputType(impl: NodeImpl): string {
  return INPUT_TYPE_NAMES[domInputType(impl)];
}

/** Display size: https://html.spec.whatwg.org/multipage/form-elements.html#concept-select-size */
export function selectSize(impl: NodeImpl): number {
  const s = attr(impl, "size");
  if (s === null) return 0;
  const m = /^[\t\n\f\r ]*\+?(\d+)/.exec(s);
  if (m === null) return 0;
  const n = Number(m[1]);
  return n > 2147483647 ? 0 : n;
}

/** `select.selectedOptions`, in tree order. */
export function selectedOptions(select: NodeImpl): NodeImpl[] {
  const out: NodeImpl[] = [];
  for (const o of listOfOptions(select, [])) if (optionSelected(o)) out.push(o);
  return out;
}

// --- labels -------------------------------------------------------------------------------

/**
 * `element.labels` as jsdom computes it: null for non-labelable elements, otherwise the label
 * elements (tree order, same tree) whose labeled control is the element (@ctrl/dom's labelsFor).
 */
export function labelsOf(impl: NodeImpl): readonly NodeImpl[] | null {
  return isLabelable(impl) ? labelsFor(impl) : null;
}
