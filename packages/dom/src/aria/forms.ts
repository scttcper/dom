// Form-control state reads (input type, value, checkedness, selectedness, labels).
//
// Specs:
//   https://html.spec.whatwg.org/multipage/input.html#attr-input-type
//   https://html.spec.whatwg.org/multipage/form-elements.html#concept-select-option-list
//   https://html.spec.whatwg.org/multipage/form-elements.html#concept-option-selectedness
//   https://html.spec.whatwg.org/multipage/forms.html#category-label
//   https://html.spec.whatwg.org/multipage/forms.html#labeled-control

import {
  ELEMENT_NODE,
  DOCUMENT_NODE,
  T,
  INPUT_TYPE_NAMES,
  attr,
  controlValue,
  inputChecked as checkedness,
  inputIndeterminate as indeterminate,
  inputType as domInputType,
  isLabelable,
  labeledControl,
  labelsFor,
  listOfOptions,
  nextInTree,
  optionSelected,
  treeRoot,
  type NodeImpl,
} from "@ctrl/dom/internal";
import { $labelsVersion, $treeVersion, derivedCache } from "@ctrl/dom/internal";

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

/**
 * The label associations of `impl`'s tree (labelable control → its labels in tree order) in one
 * walk, for resolving many elements' labels at once (Testing Library's ByLabelText, per query).
 */
export function labelMapForTree(impl: NodeImpl): Map<NodeImpl, NodeImpl[]> {
  const root = treeRoot(impl);
  // The inputs to the map are the tree (Document[$treeVersion]) and what Document[$labelsVersion]
  // counts: `for` and `id` attributes, an input turning hidden or back, a form-associated custom
  // element's upgrade. Both only grow, so their sum stamps the map, and it is reused until one
  // moves: typing into a field or toggling a class keeps it, where the document's version threw
  // it away and the next ByLabelText walked the whole document again.
  // Kept in the document's derived caches (dropped on removal, nodes/derived.ts); callers treat
  // the map and its lists as read-only.
  const doc = root.doc;
  const version = doc[$treeVersion] + doc[$labelsVersion];
  const maps = derivedCache(doc, LABEL_MAPS, newLabelMaps);
  const cached = maps.get(root);
  if (cached !== undefined && cached.version === version) return cached.map;
  const map = buildLabelMap(root);
  maps.set(root, { version, map });
  return map;
}

/** Owner token of the per-document cache (@ctrl/dom nodes/derived.ts): tree root → its label map. */
const LABEL_MAPS = {};
const newLabelMaps = (): WeakMap<NodeImpl, { version: number; map: Map<NodeImpl, NodeImpl[]> }> => new WeakMap();

function buildLabelMap(root: NodeImpl): Map<NodeImpl, NodeImpl[]> {
  const map = new Map<NodeImpl, NodeImpl[]>();
  const labels: NodeImpl[] = [];
  let anyFor = false;
  for (let n: NodeImpl | null = root; n !== null; n = nextInTree(n, root)) {
    if (n.type !== ELEMENT_NODE || n.tag !== T.label) continue;
    labels.push(n);
    if (attr(n, "for") !== null) anyFor = true;
  }
  if (labels.length === 0) return map;
  // A `for` target is the first element with that ID in the tree: the document's id index, or one
  // map for the whole walk of a shadow or detached tree (instead of a walk per label).
  let ids: Map<string, NodeImpl> | null = null;
  if (anyFor && root.type !== DOCUMENT_NODE) {
    ids = new Map();
    for (let n: NodeImpl | null = root; n !== null; n = nextInTree(n, root))
      if (n.type === ELEMENT_NODE && n.id !== "" && !ids.has(n.id)) ids.set(n.id, n);
  }
  for (const label of labels) {
    const control = ids === null ? labeledControl(label) : forControl(label, ids);
    if (control === null) continue;
    const list = map.get(control);
    if (list === undefined) map.set(control, [label]);
    else list.push(label);
  }
  return map;
}

/** https://html.spec.whatwg.org/multipage/forms.html#labeled-control with `for` targets from `ids`. */
function forControl(label: NodeImpl, ids: Map<string, NodeImpl>): NodeImpl | null {
  const forValue = attr(label, "for");
  if (forValue === null) return labeledControl(label);
  const target = forValue === "" ? undefined : ids.get(forValue);
  return target !== undefined && isLabelable(target) ? target : null;
}
