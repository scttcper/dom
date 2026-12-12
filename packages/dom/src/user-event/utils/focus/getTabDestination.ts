// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/utils/focus/getTabDestination.ts

import {
  $version,
  F_TABINDEX_ATTR,
  INPUT_TYPE_NAMES,
  type NodeImpl,
  derivedCache,
  inputChecked,
  inputType,
  nextElementInTree,
} from '@ctrl/dom/internal'
import type {Document, Element} from '../../dom-types.ts'
import {TAGS as T, implAttr, implOf} from '../../ctrl-dom.ts'
import {isDisabled, isDisabledImpl} from '../misc/isDisabled.ts'
import {isElementType} from '../misc/isElementType.ts'
import {isVisible} from '../misc/isVisible.ts'
import {checkFocusableForTab} from './isFocusable.ts'
import {FOCUSABLE_SELECTOR} from './selector.ts'

function isRadioInputImpl(impl: NodeImpl): boolean {
  return INPUT_TYPE_NAMES[inputType(impl)] === 'radio'
}

function tabIndexAttrImpl(impl: NodeImpl): number {
  return (impl.flags & F_TABINDEX_ATTR) === 0
    ? 0
    : Number(implAttr(impl, 'tabindex'))
}

/** `Number(el.getAttribute('tabindex'))`, off the wrapper on @ctrl/dom. */
function tabIndexAttr(el: Element): number {
  const impl = implOf(el)
  if (impl === null) return Number(el.getAttribute('tabindex'))
  return tabIndexAttrImpl(impl)
}

/** Upstream's sort comparator, over the tabindex values. */
function compareTabIndex(i: number, j: number): number {
  if (i === j) {
    return 0
  } else if (i === 0) {
    return 1
  } else if (j === 0) {
    return -1
  }
  return i - j
}

export function getTabDestination(activeElement: Element, shift: boolean) {
  const activeImpl = implOf(activeElement)
  if (activeImpl !== null && activeElement.ownerDocument.body !== null) {
    return getTabDestinationImpl(activeImpl, shift)
  }

  const document = activeElement.ownerDocument
  const focusableElements = document.querySelectorAll(FOCUSABLE_SELECTOR)

  // Most forms use document order. Only save explicit nonzero values if we need to sort.
  let elements: Element[] = []
  let tabIndexes: number[] | undefined
  for (let k = 0, n = focusableElements.length; k < n; k++) {
    const el = focusableElements[k] as Element
    const tabIndex = tabIndexAttr(el)
    if (el === activeElement || !(tabIndex < 0)) {
      if (tabIndex !== 0) {
        tabIndexes ??= []
        tabIndexes[elements.length] = tabIndex
      }
      elements.push(el)
    }
  }

  // tabindex has no effect if the active element has negative tabindex
  if (tabIndexes && tabIndexAttr(activeElement) >= 0) {
    // Invalid tabindex values compare as NaN. Match the upstream stable sort by removing
    // disabled elements first. In document order we can skip them as we look for the next stop.
    const indexes = tabIndexes
    const order: number[] = []
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]!
      if (el === activeElement || !isDisabled(el)) order.push(i)
    }
    order.sort((a, b) => compareTabIndex(indexes[a] ?? 0, indexes[b] ?? 0))
    elements = order.map(i => elements[i]!)
  }

  elements.unshift(document.body)
  const stops = pruneRadioGroups(elements, activeElement)
  for (let index = stops.indexOf(activeElement); ;) {
    index += shift ? -1 : 1

    // loop at overflow
    if (index === stops.length) {
      index = 0
    } else if (index === -1) {
      index = stops.length - 1
    }

    const el = stops[index]
    if (el === null) continue
    if (el === activeElement || el === document.body) return el
    if (!isDisabled(el) && isVisible(el)) return el
  }
}

/** The document's focusable elements in tree order, as of `version`. */
interface TabCandidates {
  version: number
  /** Body followed by the elements matching FOCUSABLE_SELECTOR. */
  focusable: NodeImpl[]
  /** Positions by radio name in document order. Checkedness is live. */
  radios: Map<string, number[]> | null
  /** Their tabindex attribute values (`Number(attribute)`, 0 without one), or null when all are 0. */
  tabIndexes: number[] | null
  /** Whether any element of the document could make `isDisabledImpl` true for one of them. */
  anyDisabled: boolean
}

const TAB_CANDIDATES = {}
const newTabCandidates = (): TabCandidates => ({
  version: -1,
  focusable: [],
  radios: null,
  tabIndexes: null,
  anyDisabled: false,
})

/**
 * One walk of the document per document version: Tab pressed again in an unchanged document
 * (focus moving does not change it) reads the list instead of visiting every element, as the
 * selector query this replaces read its cached result. Kept with the document's other derived
 * caches, which a removal drops, so it does not keep removed elements alive.
 */
function tabCandidates(document: Document, docImpl: NodeImpl): TabCandidates {
  const doc = document as unknown as Parameters<typeof derivedCache>[0]
  const cache = derivedCache(doc, TAB_CANDIDATES, newTabCandidates)
  const version = doc[$version]
  if (cache.version === version) return cache
  const focusable: NodeImpl[] = [implOf(document.body)!]
  let tabIndexes: number[] | null = null
  let anyDisabled = false
  for (
    let el = nextElementInTree(docImpl, docImpl);
    el !== null;
    el = nextElementInTree(el, docImpl)
  ) {
    const status = checkFocusableForTab(el)
    if ((status & 2) !== 0) anyDisabled = true
    if ((status & 1) === 0) continue
    const tabIndex = tabIndexAttrImpl(el)
    if (tabIndex !== 0) {
      if (tabIndexes === null) {
        tabIndexes = new Array<number>(focusable.length).fill(0)
      }
      tabIndexes.push(tabIndex)
    } else if (tabIndexes !== null) {
      tabIndexes.push(0)
    }
    focusable.push(el)
  }
  cache.radios = tabIndexes === null ? radioGroups(focusable) : null
  cache.version = version
  cache.focusable = focusable
  cache.tabIndexes = tabIndexes
  cache.anyDisabled = anyDisabled
  return cache
}

/**
 * @ctrl/dom NodeImpl fast path: walks the document once without building a NodeList or reading
 * wrapper getters (`type`, `name`, `checked` through React's shared value tracker).
 */
function getTabDestinationImpl(activeImpl: NodeImpl, shift: boolean): Element {
  const document = activeImpl.doc as unknown as Document
  const docImpl = implOf(document)!

  const candidates = tabCandidates(document, docImpl)
  const anyDisabled = candidates.anyDisabled
  const focusable = candidates.focusable
  const bodyImpl = focusable[0]
  const candidateIndexes = candidates.tabIndexes
  const elements =
    candidateIndexes === null
      ? focusable
      : sortedCandidates(focusable, candidateIndexes, activeImpl, anyDisabled)
  const radios =
    candidateIndexes === null ? candidates.radios : radioGroups(elements)
  const stops =
    radios === null
      ? elements
      : pruneRadioGroupsImpl(elements, radios, activeImpl, anyDisabled)
  for (let index = stops.indexOf(activeImpl); ;) {
    index += shift ? -1 : 1
    if (index === stops.length) {
      index = 0
    } else if (index === -1) {
      index = stops.length - 1
    }

    const el = stops[index]
    if (el === null) continue
    if (el === undefined) {
      // Match upstream's error when Shift+Tab starts from an element absent from stops.
      isVisible(el as unknown as Element)
      continue
    }
    if (el === activeImpl || el === bodyImpl)
      return el.node as unknown as Element
    if (
      (!anyDisabled || !isDisabledImpl(el)) &&
      isVisible(el.node as unknown as Element)
    ) {
      return el.node as unknown as Element
    }
  }
}

function sortedCandidates(
  focusable: NodeImpl[],
  candidateIndexes: number[],
  activeImpl: NodeImpl,
  anyDisabled: boolean,
): NodeImpl[] {
  // Invalid values compare as NaN. Preserve the stable sort's input order,
  // including the active element even when disabled or negatively indexed.
  const sort = tabIndexAttrImpl(activeImpl) >= 0
  const order: number[] = []
  for (let i = 1; i < focusable.length; i++) {
    const el = focusable[i]
    if (
      el === activeImpl ||
      (!(candidateIndexes[i] < 0) && (!anyDisabled || !isDisabledImpl(el)))
    ) {
      order.push(i)
    }
  }
  if (sort)
    order.sort((a, b) =>
      compareTabIndex(candidateIndexes[a], candidateIndexes[b]),
    )
  const sorted: NodeImpl[] = new Array(order.length + 1)
  sorted[0] = focusable[0]
  for (let i = 0; i < order.length; i++) sorted[i + 1] = focusable[order[i]]
  return sorted
}

function radioGroups(elements: NodeImpl[]): Map<string, number[]> | null {
  let groups: Map<string, number[]> | null = null
  for (let i = 1; i < elements.length; i++) {
    const el = elements[i]
    if (el.tag !== T.input || !isRadioInputImpl(el)) continue
    const name = implAttr(el, 'name')
    if (!name) continue
    groups ??= new Map()
    const group = groups.get(name)
    if (group) group.push(i)
    else groups.set(name, [i])
  }
  return groups
}

function pruneRadioGroupsImpl(
  elements: NodeImpl[],
  radios: Map<string, number[]>,
  active: NodeImpl,
  anyDisabled: boolean,
): (NodeImpl | null)[] {
  const activeGroup =
    active.tag === T.input && isRadioInputImpl(active)
      ? implAttr(active, 'name')
      : null
  // Snapshot before visibility checks, which can call user code and start another Tab.
  const stops: (NodeImpl | null)[] = elements.slice()
  // Map.forEach avoids allocating a [name, group] pair per group on every Tab.
  radios.forEach((group, name) => {
    // The active group keeps only the active radio. Otherwise the last enabled
    // checked radio wins, even across forms. Unchecked groups keep all stops.
    let keep: NodeImpl | undefined
    if (name === activeGroup) keep = active
    else {
      for (let i = group.length - 1; i >= 0; i--) {
        const el = elements[group[i]]
        if (inputChecked(el) && (!anyDisabled || !isDisabledImpl(el))) {
          keep = el
          break
        }
      }
      // Upstream records checked groups on a plain object (e.g. "constructor").
      if (!keep && !(name in Object.prototype)) return
    }
    for (let i = 0; i < group.length; i++) {
      const index = group[i]
      if (elements[index] !== keep) stops[index] = null
    }
  })
  return stops
}

/** Mark skipped radios in place. A checked radio only supersedes earlier stops in its own group. */
function pruneRadioGroups(stops: (Element | null)[], active: Element) {
  const activeGroup =
    isElementType(active, 'input') && active.type === 'radio'
      ? active.name
      : undefined
  // Upstream's plain object also affects radio names such as "constructor".
  const checked: Record<string, Element> = {}
  let positions: Map<string, number[]> | undefined
  // The body at index zero is always a stop.
  for (let i = 1; i < stops.length; i++) {
    const el = stops[i]!
    if (!isElementType(el, 'input') || el.type !== 'radio' || el === active)
      continue
    const name = el.name
    if (!name) continue
    // A disabled radio is no stop and its checkedness supersedes nothing. Only a checked one is
    // asked (a climb to the root each): an unchecked one that stays in the list is passed over
    // as disabled by the caller's walk, which asks every candidate anyway.
    const isChecked = el.checked
    if (name === activeGroup || (isChecked && isDisabled(el))) {
      stops[i] = null
      continue
    }
    positions ??= new Map()
    const group = positions.get(name)
    if (isChecked) {
      // Across forms, multiple radios of the same name can be checked. Keep the last in tab order.
      checked[name] = el
      if (group) {
        for (const index of group) stops[index] = null
        group.length = 0
      }
    } else if (checked[name] !== undefined) {
      stops[i] = null
      continue
    }
    if (group) group.push(i)
    else positions.set(name, [i])
  }
  return stops
}
