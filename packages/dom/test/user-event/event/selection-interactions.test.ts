import {expect, test, vi} from 'vitest'
import userEvent from '../../../src/user-event/index.ts'

// The upstream clear test patches an input's setSelectionRange, which native UI selection bypasses.
// https://github.com/testing-library/user-event/blob/v14.6.14/tests/utility/clear.ts
test('clear rejects when a contenteditable selection cannot be set', async () => {
  document.body.innerHTML = '<div contenteditable>hello</div>'
  const editable = document.querySelector('div')!
  const selection = document.getSelection()!
  selection.removeAllRanges()
  using setSelection = vi
    .spyOn(selection, 'setBaseAndExtent')
    .mockImplementation(() => {})

  await expect(userEvent.setup().clear(editable as never)).rejects.toThrow(
    /^The element content to be cleared could not be selected\.$/,
  )
  expect(setSelection).toHaveBeenCalledExactlyOnceWith(editable, 0, editable, 1)
  expect(editable.textContent).toBe('hello')
})

// https://github.com/testing-library/user-event/blob/v14.6.14/tests/utility/selectOptions/select.ts
test('selectOptions accepts an option element and switches to it', async () => {
  document.body.innerHTML = `
    <select><option>First</option><option selected>Second</option><option>Third</option></select>
  `
  const select = document.querySelector('select')!
  const [first, second, third] = select.querySelectorAll('option')
  expect(second.selected).toBe(true)

  await userEvent.setup().selectOptions(select as never, first as never)

  expect(first.selected).toBe(true)
  expect(second.selected).toBe(false)
  expect(third.selected).toBe(false)
})

// https://github.com/testing-library/user-event/blob/v14.6.14/tests/pointer/select.ts
test.each([
  ['mouse', '[MouseLeft]'],
  ['touch', '[TouchA]'],
])(
  'canceling mousedown from %s preserves focus and selection',
  async (_, keys) => {
    document.body.innerHTML = '<button>Keep focus</button><input value="hello">'
    const button = document.querySelector('button')!
    const input = document.querySelector('input')!
    button.focus()
    input.setSelectionRange(0, 0)
    const cancel = vi.fn((event: Event) => event.preventDefault())
    input.addEventListener('mousedown', cancel)

    await userEvent.setup().pointer({keys, target: input as never, offset: 4})

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(button).toHaveFocus()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(0)
  },
)
