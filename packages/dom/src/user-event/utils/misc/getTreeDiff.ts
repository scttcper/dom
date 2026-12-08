// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/utils/misc/getTreeDiff.ts

import {implOf} from '../../ctrl-dom.ts'
import type {Element} from '../../dom-types.ts'

const EMPTY_ELEMENTS: readonly Element[] = Object.freeze([])

export function getTreeDiff(a: Element | null, b: Element | null) {
  if (a === b) return [EMPTY_ELEMENTS, EMPTY_ELEMENTS, a] as const
  const leave: Element[] = []
  const enter: Element[] = []
  const implA = a !== null ? implOf(a) : null
  const implB = b !== null ? implOf(b) : null
  if ((a === null || implA !== null) && (b === null || implB !== null)) {
    let ia = implA
    let ib = implB
    // Walk NodeImpl directly (skips wrapper parentElement getters and <form> Proxies).
    while (ia !== ib) {
      if (ia !== null) {
        leave.push(ia.node as unknown as Element)
        const p = ia.parent
        ia = p !== null && p.type === 1 ? p : null
      }
      if (ib !== null) {
        enter.push(ib.node as unknown as Element)
        const p = ib.parent
        ib = p !== null && p.type === 1 ? p : null
      }
    }
    let common = ia !== null ? (ia.node as unknown as Element) : null
    while (
      leave.length &&
      enter.length &&
      leave[leave.length - 1] === enter[enter.length - 1]
    ) {
      common = leave.pop()!
      enter.pop()
    }
    return [leave, enter, common] as const
  }
  // Paths at the same depth meet without visiting ancestors above their common parent.
  while (a !== b) {
    if (a) {
      leave.push(a)
      a = a.parentElement
    }
    if (b) {
      enter.push(b)
      b = b.parentElement
    }
  }
  // Different depths reach the root at different times. Trim any common ancestors from the ends.
  let common = a
  while (
    leave.length &&
    enter.length &&
    leave[leave.length - 1] === enter[enter.length - 1]
  ) {
    common = leave.pop()!
    enter.pop()
  }
  return [leave, enter, common] as const
}
