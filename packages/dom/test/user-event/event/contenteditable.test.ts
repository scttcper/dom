import {createTestWindow} from '../../create-test-window.ts'
import {describe, expect, test} from 'vitest'
import {$ranges} from '@ctrl/dom/internal'
import userEvent from '../../../src/user-event/index.ts'
import {selectAll} from '../../../src/user-event/event/selection/selectAll.ts'
import type {Element} from '../../../src/user-event/dom-types.ts'

declare const document: any

test('selectAll prefers an empty contenteditable ancestor and sees attribute edits', () => {
  const {document} = createTestWindow({
    html: '<div contenteditable><section contenteditable="true"><b>hello</b></section></div>',
  })
  const outer = document.querySelector('div')!
  const inner = document.querySelector('section')!
  const target = document.querySelector('b')! as unknown as Element

  selectAll(target)
  expect(document.getSelection()!.anchorNode).toBe(outer)
  outer.removeAttribute('contenteditable')
  selectAll(target)
  expect(document.getSelection()!.anchorNode).toBe(inner)
  inner.setAttribute('contenteditable', 'false')
  selectAll(target)
  expect(document.getSelection()!.anchorNode).toBe(document.body)
})

/** A contenteditable with the caret in its text, and a `user` that types into it as it is. */
function setupCaret(html: string, offset: number) {
  document.body.innerHTML = `<div contenteditable="true">${html}</div>`
  const editable = document.body.firstChild
  const text = editable.firstChild
  editable.focus()
  document.getSelection().collapse(text, offset)
  return {user: userEvent.setup({delay: null}), editable, text}
}

// https://dom.spec.whatwg.org/#concept-live-range
describe('live ranges of deletions in a contenteditable', () => {
  test.each([
    {key: 'Backspace', caret: 20, left: 'abcdefghij'},
    {key: 'Delete', caret: 0, left: 'klmnopqrst'},
  ])(
    'repeated $key deletes a character per key and leaves no live range behind',
    async ({key, caret, left}) => {
      const {user, editable} = setupCaret('abcdefghijklmnopqrst', caret)
      await user.keyboard(`{${key}}`)
      const afterFirst = document[$ranges].refs.length
      await user.keyboard(`{${key}>9/}`)
      expect(editable.textContent).toBe(left)
      expect(document[$ranges].refs.length).toBe(afterFirst)
    },
  )

  test("ranges the page holds, the selection's own among them, stay live through deletions", async () => {
    const {user, editable, text} = setupCaret('abcdefghij', 5)
    const selected = document.getSelection().getRangeAt(0)
    const held = document.createRange()
    held.setStart(text, 1)
    held.setEnd(text, 8)
    await user.keyboard('{Backspace}{Backspace}{Delete}')
    expect(editable.textContent).toBe('abcghij')
    expect([held.startOffset, held.endOffset]).toEqual([1, 5])
    expect(document.getSelection().getRangeAt(0)).toBe(selected)
    expect([selected.startOffset, selected.endOffset]).toEqual([3, 3])
    text.insertData(0, '--')
    expect([held.startOffset, held.endOffset]).toEqual([3, 7])
    expect([selected.startOffset, selected.endOffset]).toEqual([5, 5])
  })
})
