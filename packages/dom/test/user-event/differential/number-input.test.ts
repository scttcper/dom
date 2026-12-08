/**
 * `<input type="number">` with intermediate values that are not valid floating-point numbers.
 *
 * https://html.spec.whatwg.org/#number-state-(type=number) — value sanitization algorithm:
 * "If the value of the element is not a valid floating-point number, then set it to the empty
 * string instead." Valid strings are kept as typed.
 *
 * Upstream user-event on jsdom normalizes the IDL value with `String(Number(v))` (a jsdom
 * workaround in document/interceptor.ts), so `e.target.value` reads "-1" after typing "-1." and
 * "-1500" after "-1.5e3". On @ctrl/dom the UI value is kept by the DOM and the IDL value is
 * sanitized like a browser. Intentional divergence, recorded in docs/deviations.md. What stays
 * identical: the UI value user-event edits (cursor positions, the characters accepted), the
 * number of input events, and `valueAsNumber`/`toHaveValue` once the text is a valid number.
 */

import {createWindow, type HTMLInputElement} from '@ctrl/dom'
import {describe, expect, test} from 'vitest'
import ctrlDomUserEvent from '../../../src/user-event/index.ts'
import {getUIValue} from '../../../src/user-event/document/index.ts'
import type {
  Document as UserDocument,
  HTMLInputElement as UserInput,
} from '../../../src/user-event/dom-types.ts'

describe('Number state (type=number) — https://html.spec.whatwg.org/#number-state-(type=number)', () => {
  test('value sanitization keeps valid strings as typed and empties invalid intermediate ones', async ({
    onTestFinished,
  }) => {
    const window = createWindow({
      html: '<!doctype html><html><body><input id="n" type="number"></body></html>',
    })
    onTestFinished(() => window.close())
    const {document} = window
    const input = document.getElementById('n') as HTMLInputElement
    const values: string[] = []
    input.addEventListener('input', () => values.push(input.value))

    const user = ctrlDomUserEvent.setup({
      document: document as unknown as UserDocument,
    })
    const target = input as unknown as UserInput
    await user.type(target, '-1.5e3')

    // '-' '-1' '-1.' '-1.5' '-1.5e' '-1.5e3' as typed; the invalid ones sanitize to ''
    expect(values).toEqual(['', '-1', '', '-1.5', '', '-1.5e3'])
    expect(getUIValue(target)).toBe('-1.5e3')
    expect(input.valueAsNumber).toBe(-1500)
  })
})
