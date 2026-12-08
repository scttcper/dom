/**
 * A `beforeinput` listener that changes the input's type: the edit that follows applies to the
 * type the input has then. @ctrl/dom/user-event reads the type once per `input()` call
 * (src/event/input.ts); upstream asks the element at each check, which is after the listener ran.
 *
 * Specs:
 *   Input Events, beforeinput — https://w3c.github.io/input-events/#event-type-beforeinput
 *   HTML, input type change — https://html.spec.whatwg.org/#input-type-change
 * Upstream: https://github.com/testing-library/user-event/blob/v14.6.14/src/event/input.ts
 */
import {describe, expect, test} from 'vitest'
import userEvent from '../../../src/user-event/index.ts'

declare const document: any

describe('typing into an input whose type a beforeinput listener changes — https://w3c.github.io/input-events/#event-type-beforeinput', () => {
  test.each([
    [
      'number',
      'text',
      'q',
      'q',
      ['keydown', 'keypress', 'beforeinput', 'input', 'keyup'],
    ],
    [
      'text',
      'number',
      'q',
      '',
      ['keydown', 'keypress', 'beforeinput', 'keyup'],
    ],
    [
      'text',
      'number',
      '7',
      '7',
      ['keydown', 'keypress', 'beforeinput', 'input', 'keyup'],
    ],
  ])(
    '%s to %s, then "%s": the value is "%s", edited by the new type\'s rules (editInputElement)',
    async (from, to, key, value, events) => {
      document.body.innerHTML = `<input type="${from}">`
      const input = document.querySelector('input')
      const seen: string[] = []
      for (const type of [
        'keydown',
        'keypress',
        'beforeinput',
        'input',
        'keyup',
      ]) {
        input.addEventListener(type, () => seen.push(type))
      }
      input.addEventListener('beforeinput', () => (input.type = to))
      const user = userEvent.setup()
      await user.click(input)
      seen.length = 0

      await user.keyboard(key)
      expect([input.type, input.value, seen]).toEqual([to, value, events])
    },
  )
})
