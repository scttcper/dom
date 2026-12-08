/**
 * Selection API — setBaseAndExtent: https://w3c.github.io/selection-api/#dom-selection-setbaseandextent
 * Selection API — collapseToStart and collapseToEnd:
 * https://w3c.github.io/selection-api/#dom-selection-collapsetostart
 * https://w3c.github.io/selection-api/#dom-selection-collapsetoend
 * HTML Standard — APIs for the text control selections: https://html.spec.whatwg.org/#set-the-selection-range
 * HTML Standard — Focusing steps: https://html.spec.whatwg.org/#focusing-steps
 */
import {createWindow} from '@ctrl/dom'
import {beforeEach, describe, expect, test, vi} from 'vitest'
import type {
  Document,
  HTMLInputElement,
} from '../../../src/user-event/dom-types.ts'
import {
  createConfig,
  createInstance,
} from '../../../src/user-event/setup/setup.ts'

let document: Document

beforeEach(() => {
  const window = createWindow()
  document = window.document as unknown as Document
  return () => window.close()
})

describe('Selection.setBaseAndExtent() — https://w3c.github.io/selection-api/#dom-selection-setbaseandextent', () => {
  test('sets the document endpoints on the input and preserves its text control selection', () => {
    document.body.innerHTML = '<span>other</span><input value="foo">'
    const input = document.querySelector<HTMLInputElement>('input')!
    const selection = document.getSelection()!
    const text = document.querySelector('span')!.firstChild!
    input.focus()
    input.setSelectionRange(3, 3)
    selection.setBaseAndExtent(text, 2, text, 2)
    expect(input.selectionStart).toBe(3)
    expect(selection.focusNode).toBe(text)

    selection.setBaseAndExtent(input, 0, input, 0)

    expect(selection.anchorNode).toBe(input)
    expect(selection.focusNode).toBe(input)
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([0, 0])
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])
  })
})

describe('Set the selection range — https://html.spec.whatwg.org/#set-the-selection-range', () => {
  test('fires select in a task after the microtask checkpoint', async () => {
    document.body.innerHTML = '<input value="foo">'
    const input = document.querySelector<HTMLInputElement>('input')!
    const onSelect = vi.fn()
    input.addEventListener('select', onSelect)

    input.setSelectionRange(1, 2)

    expect(onSelect).toHaveBeenCalledTimes(0)
    await Promise.resolve()
    expect(onSelect).toHaveBeenCalledTimes(0)
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1))
  })
})

describe('Focusing steps — https://html.spec.whatwg.org/#focusing-steps', () => {
  test('moves focus into an input in a contenteditable while retaining the document selection', () => {
    document.body.innerHTML =
      '<div contenteditable="true"><input></div><span></span>'
    const editor = document.querySelector('div')!
    const input = document.querySelector('input')!
    const span = document.querySelector('span')!
    const selection = document.getSelection()!
    editor.focus()
    selection.setBaseAndExtent(span, 0, span, 0)
    expect(document.activeElement).toBe(editor)
    expect(selection.anchorNode).toBe(span)

    input.focus()

    expect(document.activeElement).toBe(input)
    expect(selection.anchorNode).toBe(span)
  })
})

describe('Selection.collapseToStart() and collapseToEnd() — https://w3c.github.io/selection-api/#dom-selection-collapsetostart and https://w3c.github.io/selection-api/#dom-selection-collapsetoend', () => {
  test.each([
    {key: 'ArrowLeft', endpoint: 'first', offset: 2},
    {key: 'ArrowRight', endpoint: 'second', offset: 1},
  ] as const)(
    '$key collapses an extended document selection to the $endpoint endpoint',
    ({key, endpoint, offset}) => {
      document.body.innerHTML =
        '<div contenteditable="true"><span>foo</span><span>bar</span></div>'
      const editor = document.querySelector('div')!
      const first = editor.firstChild!.firstChild!
      const second = editor.lastChild!.firstChild!
      const selection = document.getSelection()!
      editor.focus()
      selection.setBaseAndExtent(first, 2, second, 1)
      expect(selection.isCollapsed).toBe(false)

      const {instance} = createInstance(createConfig({document}))
      instance.dispatchUIEvent(editor, 'keydown', {key})

      expect(selection.isCollapsed).toBe(true)
      expect(selection.focusNode).toBe({first, second}[endpoint])
      expect(selection.focusOffset).toBe(offset)
    },
  )
})
