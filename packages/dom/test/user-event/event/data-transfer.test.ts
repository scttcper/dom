/**
 * HTML Standard, the DataTransferItem interface, getAsString():
 * https://html.spec.whatwg.org/multipage/dnd.html#dom-datatransferitem-getasstring
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/tests/utils/dataTransfer/DataTransfer.ts
 */
import {describe, expect, test, vi} from 'vitest'
import {createDataTransfer} from '../../../src/user-event/utils/dataTransfer/DataTransfer.ts'

describe('The DataTransferItem interface — https://html.spec.whatwg.org/multipage/dnd.html#dom-datatransferitem-getasstring', () => {
  test('getAsString never invokes the callback for a file item', async () => {
    const transfer = createDataTransfer(window as never)
    const item = transfer.items.add(new File(['payload'], 'file.txt'))!
    const callback = vi.fn()

    item.getAsString(callback)
    await new Promise<void>(resolve => setTimeout(resolve, 0))

    expect(callback).not.toHaveBeenCalled()
  })
})
