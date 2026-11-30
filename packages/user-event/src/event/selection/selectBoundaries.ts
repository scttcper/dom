// Not in upstream: what `selection.removeAllRanges(); selection.addRange(range)` does for a
// range with these boundary points, without the range.
//
// Upstream's mouse selection makes a live range (or a clone of one) for every press and every
// pointer move and hands it to the selection, which drops it at the next. A live range has to be
// kept up to date by every DOM mutation until it is collected, so each one made the mutations
// after it slower (@ctrl/dom's src/traversal/live.ts). Selection.setBaseAndExtent() gives the
// same selection: the anchor is the start and the focus the end, a range's start never follows
// its end, and both leave the direction forwards.

import {implOf, treeRoot} from '../../ctrl-dom.ts'
import type {Document, Node} from '../../dom-types.ts'

export function selectBoundaries(
  document: Document,
  startNode: Node,
  startOffset: number,
  endNode: Node,
  endOffset: number,
) {
  const selection = document.getSelection()
  if (!selection) return
  const startImpl = implOf(startNode)
  const docImpl = startImpl !== null ? implOf(document) : null
  let inDoc: boolean
  if (startImpl !== null && docImpl !== null) {
    const endImpl = endNode === startNode ? startImpl : implOf(endNode)
    inDoc =
      endImpl !== null &&
      treeRoot(startImpl) === docImpl &&
      (endImpl === startImpl || treeRoot(endImpl) === docImpl)
  } else {
    inDoc =
      startNode.getRootNode() === document &&
      (endNode === startNode || endNode.getRootNode() === document)
  }
  if (inDoc) {
    // Calling setBaseAndExtent directly lets @ctrl/dom's Selection update its owned Range
    // in place without retiring and reallocating a new live Range on every click/drag move.
    // Upstream removes the ranges and adds a new one, which is a selection change even when the
    // new range has the boundaries of the old: in that case alone, remove first, so a click where
    // the caret already is still fires `selectionchange`.
    if (
      selection.rangeCount !== 0 &&
      selection.anchorNode === startNode &&
      selection.anchorOffset === startOffset &&
      selection.focusNode === endNode &&
      selection.focusOffset === endOffset
    ) {
      selection.removeAllRanges()
    }
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
  } else {
    // In a shadow tree or outside the document addRange() ignores the range
    // (https://w3c.github.io/selection-api/#dom-selection-addrange); keep that to the DOM.
    selection.removeAllRanges()
    const range = document.createRange()
    range.setStart(startNode, startOffset)
    range.setEnd(endNode, endOffset)
    selection.addRange(range)
  }
}
