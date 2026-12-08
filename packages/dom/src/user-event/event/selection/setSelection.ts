// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/event/selection/setSelection.ts

import type {HTMLInputElement, Node} from '../../dom-types.ts'
import {hasOwnSelection} from '../../utils/index.ts'
import {setUISelection} from '../../document/index.ts'
import {getElement} from './getTargetTypeAndSelection.ts'

/**
 * Set the selection
 */
export function setSelection({
  focusNode,
  focusOffset,
  anchorNode = focusNode,
  anchorOffset = focusOffset,
}: {
  anchorNode?: Node
  /** DOM offset */
  anchorOffset?: number
  focusNode: Node
  focusOffset: number
}) {
  const element = getElement(focusNode)
  if (element && hasOwnSelection(element)) {
    return setUISelection(focusNode as HTMLInputElement, {
      anchorOffset,
      focusOffset,
    })
  }

  anchorNode.ownerDocument
    ?.getSelection()
    ?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
}
