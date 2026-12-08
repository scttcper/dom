// Ported from @testing-library/user-event v14.6.14 (MIT)
// https://github.com/testing-library/user-event/blob/v14.6.14/tests/utils/edit/setFiles.ts
//
// @ts-nocheck -- ported verbatim; upstream types these tests against lib.dom, which this monorepo
// does not load (we are the DOM). Vitest does not typecheck; src/ is fully typed.

import {createFileList, setFiles} from '#src/utils/index.ts'
import {setup} from '#testHelpers'

test('set files', () => {
  const {element} = setup<HTMLInputElement & {type: 'file'}>(
    `<input type="file"/>`,
  )

  const list = createFileList(window, [new File(['foo'], 'foo.txt')])
  setFiles(element, list)

  expect(element).toHaveProperty('files', list)
  expect(element).toHaveValue('C:\\fakepath\\foo.txt')
})

test('switching type resets value', () => {
  const {element} = setup<HTMLInputElement>(`<input type="text"/>`)

  element.type = 'file'

  expect(element).toHaveValue('')

  const list = createFileList(window, [new File(['foo'], 'foo.txt')])
  setFiles(element as HTMLInputElement & {type: 'file'}, list)

  element.type = 'file'

  expect(element).toHaveValue('C:\\fakepath\\foo.txt')

  element.type = 'text'

  expect(element).toHaveValue('')
  expect(element).toHaveProperty('type', 'text')
})

test('setting value resets `files`', () => {
  const {element} = setup<HTMLInputElement & {type: 'file'}>(
    `<input type="file"/>`,
  )

  const list = createFileList(window, [new File(['foo'], 'foo.txt')])
  setFiles(element, list)

  // Everything but an empty string throws an error in the browser
  // TODO: Research why this behavior is inconsistent
  // expect(() => {
  //   element.value = 'foo'
  // }).toThrow()

  expect(element).toHaveProperty('files', list)

  element.value = ''

  expect(element).toHaveProperty('files', expect.objectContaining({length: 0}))
})

test('is save to call multiple times', () => {
  const {element} = setup<HTMLInputElement & {type: 'file'}>(
    `<input type="file"/>`,
  )

  const list = createFileList(window, [new File(['foo'], 'foo.txt')])
  setFiles(element, list)
  setFiles(element, list)

  expect(element).toHaveValue('C:\\fakepath\\foo.txt')
  element.value = ''
  expect(element).toHaveValue('')
})
