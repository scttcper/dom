// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/src/utils/misc/getWindow.ts

import {implOf} from '../../ctrl-dom.ts'
import type {Document, Node} from '../../dom-types.ts'
export function getWindow(node: Node) {
  const impl = implOf(node)
  if (impl !== null) {
    const view = (impl.doc as unknown as Document).defaultView
    if (view) return view
  } else if (isDocument(node)) {
    if (node.defaultView) return node.defaultView
  } else {
    const view = node.ownerDocument?.defaultView
    if (view) return view
  }
  throw new Error(
    `Could not determine window of node. Node was ${describe(node)}`,
  )
}

function isDocument(node: Node): node is Document {
  return node.nodeType === 9
}

function describe(val: unknown) {
  return typeof val === 'function'
    ? `function ${val.name}`
    : val === null
      ? 'null'
      : // eslint-disable-next-line @typescript-eslint/no-base-to-string
        String(val)
}
