// Ported from @testing-library/user-event v14.6.8 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.8/src/event/selection/modifySelectionPerMouse.ts

import {
  compareBoundaryPoints,
  implOf,
  nodeLength,
  treeRoot,
} from '../../ctrl-dom.ts'
import type {Document, Element, Node, Range} from '../../dom-types.ts'
import {setUISelection} from '../../document/index.ts'
import {type SelectionRange} from './index.ts'
import {resolveCaretPosition} from './resolveCaretPosition.ts'
import {selectBoundaries} from './selectBoundaries.ts'
import {type MouseSelectionAnchor} from './setSelectionPerMouse.ts'

export function modifySelectionPerMouseMove(
  selectionRange: Range | SelectionRange | MouseSelectionAnchor,
  {
    document,
    target,
    node,
    offset,
  }: {
    document: Document
    target: Element
    node?: Node
    offset?: number
  },
) {
  const selectionFocus = resolveCaretPosition({target, node, offset})

  if ('node' in selectionRange) {
    // When the mouse is dragged outside of an input/textarea,
    // the selection is extended to the beginning or end of the input
    // depending on pointer position.
    // TODO: extend selection according to pointer position
    /* istanbul ignore else */
    if (selectionFocus.node === selectionRange.node) {
      const anchorOffset =
        selectionFocus.offset < selectionRange.start
          ? selectionRange.end
          : selectionRange.start
      const focusOffset =
        selectionFocus.offset > selectionRange.end ||
        selectionFocus.offset < selectionRange.start
          ? selectionFocus.offset
          : selectionRange.end

      setUISelection(selectionRange.node, {anchorOffset, focusOffset})
    }
  } else {
    // Upstream clones the range, moves the clone's start or end to the pointer and adds the
    // clone to the selection. The boundary points it would have: a point before the range
    // becomes its start, one after it its end.
    let startNode = selectionRange.startContainer
    let startOffset = selectionRange.startOffset
    let endNode = selectionRange.endContainer
    let endOffset = selectionRange.endOffset
    let cmp: number
    if ('comparePoint' in selectionRange) {
      cmp = selectionRange.comparePoint(
        selectionFocus.node,
        selectionFocus.offset,
      )
    } else {
      const focusImpl = implOf(selectionFocus.node)!
      const startImpl = implOf(startNode)!
      const endImpl = implOf(endNode)!
      const focusOffset = Number(selectionFocus.offset) >>> 0
      startOffset = Math.min(startOffset, nodeLength(startImpl))
      endOffset = Math.min(endOffset, nodeLength(endImpl))
      if (treeRoot(focusImpl) !== treeRoot(startImpl)) {
        throw new DOMException(
          'The given Node is not in the same tree as the Range.',
          'WrongDocumentError',
        )
      }
      if (focusImpl.type === 10) {
        throw new DOMException(
          "DocumentType Node can't be used as boundary point.",
          'InvalidNodeTypeError',
        )
      }
      if (focusOffset > nodeLength(focusImpl)) {
        throw new DOMException(
          `There is no child at offset ${focusOffset}.`,
          'IndexSizeError',
        )
      }
      if (
        compareBoundaryPoints(focusImpl, focusOffset, startImpl, startOffset) <
        0
      ) {
        cmp = -1
      } else if (
        compareBoundaryPoints(focusImpl, focusOffset, endImpl, endOffset) > 0
      ) {
        cmp = 1
      } else {
        cmp = 0
      }
    }
    if (cmp < 0) {
      startNode = selectionFocus.node
      startOffset = selectionFocus.offset
    } else if (cmp > 0) {
      endNode = selectionFocus.node
      endOffset = selectionFocus.offset
    }
    selectBoundaries(document, startNode, startOffset, endNode, endOffset)
  }
}
