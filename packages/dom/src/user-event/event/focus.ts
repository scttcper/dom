// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/focus.ts

import {implOf} from '../ctrl-dom.ts'
import type {Document, Element, HTMLElement} from '../dom-types.ts'
import {
  findClosest,
  getActiveElement,
  isFocusable,
  isFocusableImpl,
} from '../utils/index.ts'
import {updateSelectionOnFocus} from './selection/index.ts'
import {wrapEvent} from './wrapEvent.ts'

// Browsers do not dispatch FocusEvent if the document does not have focus.
// TODO: simulate FocusEvent in browsers

/**
 * Focus closest focusable element.
 */
export function focusElement(element: Element) {
  const impl = implOf(element)
  let doc: Document
  let body: HTMLElement
  let target: HTMLElement | undefined
  if (impl !== null) {
    doc = impl.doc as unknown as Document
    body = doc.body
    const bodyImpl = implOf(body)
    let cur = impl
    do {
      if (isFocusableImpl(cur)) {
        target = cur.node as unknown as HTMLElement
        break
      }
      const p = cur.parent
      cur = p !== null && p.type === 1 ? p : null!
    } while (cur !== null && cur !== bodyImpl)
  } else {
    doc = element.ownerDocument
    body = doc.body
    target = findClosest(element, isFocusable)
  }

  const activeElement = getActiveElement(doc)
  if ((target ?? body) === activeElement) {
    return
  } else if (target) {
    wrapEvent(() => target.focus(), element)
  } else {
    wrapEvent(() => (activeElement as HTMLElement | null)?.blur(), element)
  }

  updateSelectionOnFocus(target ?? body)
}

export function blurElement(element: Element) {
  if (!isFocusable(element)) return

  const wasActive = getActiveElement(element.ownerDocument) === element
  if (!wasActive) return

  wrapEvent(() => element.blur(), element)
}
