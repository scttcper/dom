// Ported from @testing-library/user-event v14.6.8 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.8/src/utils/focus/isFocusable.ts

import {
  F_CONTENTEDITABLE_ATTR,
  F_HTML,
  F_TABINDEX_ATTR,
  type NodeImpl,
  asciiLowercase,
  matches,
} from '@ctrl/dom/internal'
import {TAGS as T, implAttr, implOf} from '../../ctrl-dom.ts'
import type {Element, HTMLElement} from '../../dom-types.ts'
import {FOCUSABLE_SELECTOR} from './selector.ts'

function matchesContentEditable(impl: NodeImpl): boolean {
  if ((impl.flags & F_CONTENTEDITABLE_ATTR) === 0) return false
  const ce = implAttr(impl, 'contenteditable')
  return ce === '' || ce === 'true'
}

function matchesFocusableAttrs(
  impl: NodeImpl,
  checkDisabled: boolean,
): boolean {
  if (
    (impl.flags & F_TABINDEX_ATTR) !== 0 &&
    implAttr(impl, 'tabindex') !== null &&
    (!checkDisabled || implAttr(impl, 'disabled') === null)
  ) {
    return true
  }
  return matchesContentEditable(impl)
}

/**
 * NodeImpl fast path equivalent to `element.matches(FOCUSABLE_SELECTOR)` (selector.ts).
 * Matches all 9 selector branches identically, falling back to `matches()` for non-HTML nodes.
 */
export function isFocusableImpl(impl: NodeImpl): boolean {
  if ((impl.flags & F_HTML) === 0) return matches(impl, FOCUSABLE_SELECTOR)
  const tag = impl.tag
  if (tag === T.input) {
    if (implAttr(impl, 'disabled') !== null) return matchesContentEditable(impl)
    const t = implAttr(impl, 'type')
    if (
      t !== null &&
      t.length === 6 &&
      (t === 'hidden' || asciiLowercase(t) === 'hidden')
    ) {
      return matchesFocusableAttrs(impl, false)
    }
    return true
  }
  if (tag === T.button || tag === T.select || tag === T.textarea) {
    if (implAttr(impl, 'disabled') === null) return true
    return matchesContentEditable(impl)
  }
  if (tag === T.a && implAttr(impl, 'href') !== null) return true
  if (tag === T.summary) {
    const p = impl.parent
    if (p !== null && p.type === 1 && p.name === 'details') return true
  }
  return matchesFocusableAttrs(impl, true)
}

/**
 * Combined focusability + disabled-source check for `getTabDestinationImpl`:
 * bit 1 = matches FOCUSABLE_SELECTOR, bit 2 = element could make `isDisabledImpl` return true
 * for itself or a descendant. Lets tab navigation skip ancestor `isDisabledImpl` climbs when
 * no element in the document can disable anything.
 */
export function checkFocusableForTab(impl: NodeImpl): number {
  if ((impl.flags & F_HTML) === 0) {
    return (
      (matches(impl, FOCUSABLE_SELECTOR) ? 1 : 0) |
      (impl.attrs !== null ? 2 : 0)
    )
  }
  const tag = impl.tag
  const mayDisablePrefix =
    (tag === 0 || impl.prefix !== null) && impl.attrs !== null ? 2 : 0
  if (tag === T.input) {
    if (implAttr(impl, 'disabled') !== null) {
      return (matchesContentEditable(impl) ? 1 : 0) | 2
    }
    const t = implAttr(impl, 'type')
    if (
      t !== null &&
      t.length === 6 &&
      (t === 'hidden' || asciiLowercase(t) === 'hidden')
    ) {
      return (matchesFocusableAttrs(impl, false) ? 1 : 0) | mayDisablePrefix
    }
    return 1 | mayDisablePrefix
  }
  if (tag === T.button || tag === T.select || tag === T.textarea) {
    if (implAttr(impl, 'disabled') !== null) {
      return (matchesContentEditable(impl) ? 1 : 0) | 2
    }
    return 1 | mayDisablePrefix
  }
  if (tag === T.fieldset || tag === T.optgroup || tag === T.option) {
    if (implAttr(impl, 'disabled') !== null) {
      return (matchesContentEditable(impl) ? 1 : 0) | 2
    }
    return (matchesFocusableAttrs(impl, false) ? 1 : 0) | mayDisablePrefix
  }
  if (tag === T.a && implAttr(impl, 'href') !== null) {
    return 1 | mayDisablePrefix
  }
  if (tag === T.summary) {
    const p = impl.parent
    if (p !== null && p.type === 1 && p.name === 'details') {
      return 1 | mayDisablePrefix
    }
  }
  return (matchesFocusableAttrs(impl, true) ? 1 : 0) | mayDisablePrefix
}

export function isFocusable(element: Element): element is HTMLElement {
  const impl = implOf(element)
  if (impl !== null) return isFocusableImpl(impl)
  return element.matches(FOCUSABLE_SELECTOR)
}
